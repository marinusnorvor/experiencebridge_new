"""Builds the Passport from recorded facts. It reads only: nothing here is stored or claimed by the browser.

Each function loads one kind of record for every participation at once, so the number of queries stays fixed.
"""

from collections import defaultdict

from sqlalchemy import func, select
from sqlalchemy.orm import aliased

from app.applications.models import Participation
from app.assessments.models import Artifact, MentorReview, OrganizationReview, Submission
from app.core.commands import AuditEvent
from app.identity.models import User
from app.organizations.models import Organization
from app.projects.models import Project, TermsVersion

FINALISED = {"completed", "partially_completed"}
STOPPED = {"withdrawn", "cancelled"}

STATUS_LIMITS = {
    "active": "This project is still in progress.",
    "under_review": "The organisation has not confirmed the outcome of this project yet.",
    "partially_completed": "This project was partly completed.",
    "withdrawn": "The student withdrew before this project was finished.",
    "cancelled": "This project was cancelled before it was finished.",
}
MENTOR_LIMITS = {
    None: "No mentor has assessed {work}.",
    "revision_requested": "The mentor asked for changes to {work}.",
    "unable_to_assess": "The mentor could not assess {work}.",
}
ORGANIZATION_LIMITS = {
    None: "The organisation has not accepted {work} yet.",
    "revisions_requested": "The organisation asked for changes to {work}.",
    "rejected": "The organisation did not accept {work}.",
}


def build_entries(db, user, participation_id=None) -> list[dict]:
    """The student's own entries, newest first. The owner filter lives here so no caller can forget it."""
    query = (
        select(Participation, TermsVersion.snapshot, Organization)
        .join(TermsVersion, TermsVersion.id == Participation.accepted_terms_version_id)
        .join(Project, Project.id == Participation.project_id)
        .join(Organization, Organization.id == Project.organization_id)
        .where(Participation.student_user_id == user.id)
        .order_by(Participation.created_at.desc(), Participation.id)
    )
    if participation_id is not None:
        query = query.where(Participation.id == participation_id)
    rows = db.execute(query).all()

    submissions = latest_submissions(db, [part.id for part, _, _ in rows])
    submission_ids = [sub.id for subs in submissions.values() for sub in subs]
    artifacts = artifacts_by_submission(db, submission_ids)
    mentor_reviews = current_reviews(db, MentorReview, MentorReview.author_user_id, submission_ids)
    organization_reviews = current_reviews(db, OrganizationReview, OrganizationReview.reviewer_user_id, submission_ids)
    finalised_at = finalisation_times(db, [part.id for part, _, _ in rows if part.status in FINALISED])

    entries = []
    for part, snapshot, org in rows:
        subs = submissions[part.id]
        if part.status in STOPPED and not subs:
            continue
        milestones = [m["title"] for m in snapshot.get("scope", {}).get("milestones", [])]
        deliverables = [
            deliverable(sub, milestones, artifacts[sub.id], mentor_reviews.get(sub.id), organization_reviews.get(sub.id))
            for sub in subs
        ]
        accepted = any("organization_accepted" in d["provenance"] for d in deliverables)
        organization_verified = org.verification_status == "verified"
        entries.append({
            "participation_id": part.id,
            "project_id": part.project_id,
            "project_title": snapshot["title"],
            "project_description": snapshot["description"],
            "organization_name": org.display_name,
            "organization_verified": organization_verified,
            "participation_status": part.status,
            "started_at": part.started_at or part.created_at,
            "completed_at": finalised_at.get(part.id),
            "verified": accepted and part.status in FINALISED,
            "deliverables": deliverables,
            "limits": limits(part, milestones, deliverables, organization_verified),
            "data_origin": part.data_origin,
        })
    return entries


def latest_submissions(db, participation_ids):
    """The newest submitted revision of each milestone. Drafts and withdrawn work are not evidence."""
    newest = (
        select(Submission.id, func.row_number().over(
            partition_by=(Submission.participation_id, Submission.milestone_index),
            order_by=Submission.revision_no.desc(),
        ).label("position"))
        .where(Submission.participation_id.in_(participation_ids),
               Submission.status.in_(["submitted", "revision_requested"]),
               Submission.submitted_at.is_not(None))
        .subquery()
    )
    grouped = defaultdict(list)
    for sub in db.scalars(select(Submission).join(newest, newest.c.id == Submission.id)
                          .where(newest.c.position == 1).order_by(Submission.milestone_index)):
        grouped[sub.participation_id].append(sub)
    return grouped


def artifacts_by_submission(db, submission_ids):
    grouped = defaultdict(list)
    for artifact in db.scalars(select(Artifact).where(Artifact.submission_id.in_(submission_ids))
                               .order_by(Artifact.created_at, Artifact.id)):
        grouped[artifact.submission_id].append({"kind": artifact.kind, "label": artifact.label, "url": artifact.url})
    return grouped


def current_reviews(db, model, reviewer_id, submission_ids):
    """The review that stands for each submission: not replaced by a correction, and the newest if several remain."""
    correction = aliased(model)
    rows = db.execute(
        select(model, User.display_name).join(User, User.id == reviewer_id)
        .where(model.submission_id.in_(submission_ids),
               ~select(correction.id).where(correction.supersedes_review_id == model.id).exists())
        .order_by(model.created_at, model.id)
    )
    return {review.submission_id: (review, name) for review, name in rows}


def finalisation_times(db, participation_ids):
    """Participations don't store when they were finalised, but the audit record does."""
    rows = db.execute(
        select(AuditEvent.entity_id, func.max(AuditEvent.created_at))
        .where(AuditEvent.event_type == "participation.finalized", AuditEvent.entity_id.in_(participation_ids))
        .group_by(AuditEvent.entity_id)
    )
    return {participation_id: finalised_at for participation_id, finalised_at in rows}


def deliverable(sub, milestones, artifacts, mentor, organization):
    provenance = ["self_reported", "platform_recorded"]
    mentor_review = organization_review = None
    if mentor:
        review, name = mentor
        if review.decision == "reviewed":
            provenance.append("mentor_reviewed")
        # manager_summary is written for the organisation, so it is left out on purpose.
        mentor_review = {
            "review_id": review.id, "mentor_name": name, "decision": review.decision,
            "observations": review.observations, "feedback": review.participant_feedback,
            "reviewed_at": review.created_at, "corrected": review.supersedes_review_id is not None,
        }
    if organization:
        review, name = organization
        if review.decision == "accepted":
            provenance.append("organization_accepted")
        organization_review = {
            "review_id": review.id, "reviewer_name": name, "decision": review.decision,
            "criteria_results": review.criteria_results, "explanation": review.explanation,
            "reviewed_at": review.created_at, "corrected": review.supersedes_review_id is not None,
        }
    return {
        "submission_id": sub.id,
        "milestone_index": sub.milestone_index,
        "milestone_title": milestone_title(milestones, sub.milestone_index),
        "revision_no": sub.revision_no,
        "submitted_at": sub.submitted_at,
        "summary": sub.summary,
        "contribution_statement": sub.contribution_statement,
        "provenance": provenance,
        "artifacts": artifacts,
        "mentor_review": mentor_review,
        "organization_review": organization_review,
    }


def milestone_title(milestones, index):
    return milestones[index] if index < len(milestones) else f"Milestone {index + 1}"


def limits(part, milestones, deliverables, organization_verified) -> list[str]:
    """Plain sentences on what the entry does not prove. Milestones are named only when they differ."""
    sentences = []
    if part.status in STATUS_LIMITS:
        sentences.append(STATUS_LIMITS[part.status])
    if not deliverables:
        sentences.append("No work has been submitted.")
    else:
        submitted = {d["milestone_index"] for d in deliverables}
        sentences += [f"No work was submitted for “{title}”." for index, title in enumerate(milestones) if index not in submitted]
        sentences += review_limits(deliverables, len(milestones), "organization_review", ORGANIZATION_LIMITS)
        sentences += review_limits(deliverables, len(milestones), "mentor_review", MENTOR_LIMITS)
    if not organization_verified:
        sentences.append("The organisation's identity is not currently verified.")
    if part.data_origin == "synthetic":
        sentences.append("This is demonstration data, not a real project.")
    return sentences


def review_limits(deliverables, milestone_count, key, wording):
    decisions = [d[key]["decision"] if d[key] else None for d in deliverables]
    if len(deliverables) >= milestone_count and len(set(decisions)) == 1:
        return [wording[decisions[0]].format(work="this work")] if decisions[0] in wording else []
    return [wording[decision].format(work=f"“{d['milestone_title']}”")
            for d, decision in zip(deliverables, decisions) if decision in wording]
