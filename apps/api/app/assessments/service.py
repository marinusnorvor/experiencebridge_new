"""Rules about revisions and current reviews, shared by review, correction and completion routes."""
from sqlalchemy import select
from app.assessments.models import Submission, MentorReview, OrganizationReview
from app.core.commands import fail

SENT = ("submitted", "revision_requested")
ENDED = {"completed", "partially_completed", "withdrawn", "cancelled"}


def require_not_ended(part):
    if part.status in ENDED:
        fail("INVALID_STATE", "This participation has ended, so its work can no longer be reviewed.")


def current_review(db, model, submission_id):
    """The newest review that no correction has replaced."""
    replaced = select(model.supersedes_review_id).where(model.supersedes_review_id.is_not(None))
    return db.scalar(select(model).where(model.submission_id == submission_id, model.id.not_in(replaced))
                     .order_by(model.created_at.desc(), model.id.desc()).limit(1))


def latest_sent_revision(db, participation_id, milestone_index):
    return db.scalar(select(Submission).where(
        Submission.participation_id == participation_id, Submission.milestone_index == milestone_index,
        Submission.status.in_(SENT),
    ).order_by(Submission.revision_no.desc()).limit(1))


def is_accepted(db, submission):
    review = current_review(db, OrganizationReview, submission.id)
    return bool(review and review.decision == "accepted")


def require_not_accepted(db, previous):
    if previous and is_accepted(db, previous):
        fail("INVALID_STATE", f"The organisation has accepted version {previous.revision_no}, so a new version can't be sent. "
                              "If more changes are needed, ask the organisation to change its decision first.")


def require_latest_revision(db, submission):
    latest = latest_sent_revision(db, submission.participation_id, submission.milestone_index)
    if latest and latest.revision_no > submission.revision_no:
        fail("OUTDATED_REVISION", f"This is an earlier version. Review version {latest.revision_no}, the latest one, instead.")


def require_mentor_reviewed(db, submission):
    review = current_review(db, MentorReview, submission.id)
    if not review:
        fail("INVALID_STATE", "Deliverable acceptance requires a prior mentor review on this submission.")
    if review.decision != "reviewed":
        fail("INVALID_STATE", "Acceptance needs the mentor's current review to say the work was reviewed. "
                              "It currently asks for a revision or says the mentor couldn't assess it.")


def require_complete_evidence(db, part, project):
    for index in range(len(project.scope.get("milestones", []))):
        submission = db.scalar(select(Submission).where(Submission.participation_id == part.id, Submission.milestone_index == index).order_by(Submission.revision_no.desc()).limit(1))
        if submission and submission.status == "draft":
            # A draft started before acceptance can no longer be sent, so it mustn't block completion.
            sent = latest_sent_revision(db, part.id, index)
            if sent and is_accepted(db, sent):
                submission = sent
        mentor = organization = None
        if submission and submission.status == "submitted":
            mentor = current_review(db, MentorReview, submission.id)
            organization = current_review(db, OrganizationReview, submission.id)
        if not mentor or mentor.decision != "reviewed" or not organization or organization.decision != "accepted":
            fail("COMPLETION_BLOCKED", f"Milestone {index + 1} needs current mentor review and organization acceptance on its latest submitted revision.")
