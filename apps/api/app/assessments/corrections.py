"""Corrections to a review. The original stays; a new record replaces it as the current one."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select

from app.applications.models import Participation
from app.assessments.models import MentorReview, OrganizationReview, Submission
from app.assessments.router import require_accepted_mentor, require_assigned_reviewer, require_workspace
from app.assessments.schemas import (
    MentorReviewCorrection, MentorReviewView, OrganizationReviewCorrection, OrganizationReviewRead,
)
from app.assessments.service import current_review, latest_sent_revision, require_latest_revision, require_mentor_reviewed
from app.core.access import Actor, DB, command_response, demonstration_environment, read_record, serialize
from app.core.commands import audit, execute, fail, precondition

router = APIRouter(tags=["Assessments & Reviews"], dependencies=[Depends(demonstration_environment)])

CLOSED = {"completed", "partially_completed", "withdrawn", "cancelled"}


def authorize_correction(db, model, review_id, user):
    review = read_record(db, model, review_id)
    sub = read_record(db, Submission, review.submission_id)
    part = read_record(db, Participation, sub.participation_id)
    require_workspace(db, part, user)
    author = review.author_user_id if model is MentorReview else review.reviewer_user_id
    if author != user.id:
        fail("FORBIDDEN", "Only the person who wrote this review can correct it.", 403)
    return sub, part


def locked_for_correction(db, model, review_id, request):
    review = read_record(db, model, review_id)
    sub = read_record(db, Submission, review.submission_id)
    part = read_record(db, Participation, sub.participation_id, lock=True)
    sub = read_record(db, Submission, sub.id, lock=True)
    precondition(request, review)
    if part.status in CLOSED:
        fail("INVALID_STATE", "This participation has ended, so its reviews can no longer be corrected.")
    replaced = db.scalar(select(model.id).where(model.supersedes_review_id == review.id))
    if replaced or current_review(db, model, sub.id).id != review.id:
        fail("REVIEW_REPLACED", "A newer review has replaced this one. Reload and correct the current review.")
    return review, sub


def settle_status(db, sub):
    """Follow the current reviews of the latest version; earlier versions keep their recorded status."""
    latest = latest_sent_revision(db, sub.participation_id, sub.milestone_index)
    if latest and latest.id == sub.id:
        mentor = current_review(db, MentorReview, sub.id)
        organization = current_review(db, OrganizationReview, sub.id)
        asks = (mentor and mentor.decision == "revision_requested") or (organization and organization.decision == "revisions_requested")
        sub.status = "revision_requested" if asks else "submitted"
    sub.row_version += 1


@router.post("/mentor-reviews/{review_id}/corrections", status_code=201, response_model=MentorReviewView)
def correct_mentor_review(review_id: UUID, body: MentorReviewCorrection, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        sub, part = authorize_correction(db, MentorReview, review_id, user)
        require_accepted_mentor(db, part, user)

    def action():
        original, sub = locked_for_correction(db, MentorReview, review_id, request)
        review = MentorReview(
            submission_id=original.submission_id,
            assignment_id=original.assignment_id,
            author_user_id=user.id,
            decision=body.decision,
            observations=[obs.model_dump(mode="json") for obs in body.observations],
            participant_feedback=body.participant_feedback,
            manager_summary=body.manager_summary,
            supersedes_review_id=original.id,
            correction_reason=body.correction_reason,
        )
        db.add(review)
        db.flush()
        settle_status(db, sub)
        audit(db, user, request, "mentor_review.corrected", review, decision=body.decision, supersedes=str(original.id))
        return serialize(review)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.post("/organization-reviews/{review_id}/corrections", status_code=201, response_model=OrganizationReviewRead)
def correct_organization_review(review_id: UUID, body: OrganizationReviewCorrection, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        sub, part = authorize_correction(db, OrganizationReview, review_id, user)
        require_assigned_reviewer(db, part, user)

    def action():
        original, sub = locked_for_correction(db, OrganizationReview, review_id, request)
        if body.decision == "accepted":
            require_latest_revision(db, sub)
            require_mentor_reviewed(db, sub)
        review = OrganizationReview(
            submission_id=original.submission_id,
            project_id=original.project_id,
            reviewer_user_id=user.id,
            decision=body.decision,
            criteria_results=[c.model_dump(mode="json") for c in body.criteria_results],
            explanation=body.explanation,
            supersedes_review_id=original.id,
            correction_reason=body.correction_reason,
        )
        db.add(review)
        db.flush()
        settle_status(db, sub)
        audit(db, user, request, "organization_review.corrected", review, decision=body.decision, supersedes=str(original.id))
        return serialize(review)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))
