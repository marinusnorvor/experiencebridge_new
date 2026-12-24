"""Closing a project to new applications, and cancelling it."""

from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select

from app.applications.models import Application, Offer, Participation
from app.core.access import (
    Actor,
    DB,
    command_response,
    demonstration_environment,
    read_record,
    require_manager,
    serialize,
)
from app.core.commands import audit, ensure_utc, execute, fail, precondition
from app.mentorship.models import MentorAssignment
from app.projects.models import Project
from app.projects.queries import add_published_terms_ids
from app.projects.schemas import Empty, ProjectRead, RequiredReason

router = APIRouter(tags=["Supervisor workflow"], dependencies=[Depends(demonstration_environment)])

CANCELLABLE = {"draft", "changes_requested", "pending_review", "open", "closed_to_applications", "in_progress"}


def project_result(db, project):
    result = serialize(project)
    add_published_terms_ids(db, [result], include_submitted=True)
    return result


def lock_rows(db, model, project_id, statuses):
    return db.scalars(
        select(model).where(model.project_id == project_id, model.status.in_(statuses))
        .order_by(model.id).with_for_update().execution_options(populate_existing=True)
    ).all()


def lock_unfinished_work(db, project_id):
    # Applications, then offers, then participations: the same direction as offering and accepting,
    # which hold one of these rows while they wait for the project.
    return (
        lock_rows(db, Application, project_id, ["submitted", "under_review", "shortlisted", "offered"]),
        lock_rows(db, Offer, project_id, ["offered"]),
        lock_rows(db, Participation, project_id, ["active", "under_review"]),
        lock_rows(db, MentorAssignment, project_id, ["proposed", "accepted"]),
    )


@router.post("/projects/{project_id}/close-applications", response_model=ProjectRead)
def close_applications(project_id: UUID, body: Empty, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)

    def action():
        project = read_record(db, Project, project_id, lock=True)
        precondition(request, project)
        if project.status != "open":
            fail("INVALID_STATE", "Only an open project can be closed to new applications.")
        project.status = "closed_to_applications"
        project.row_version += 1
        audit(db, user, request, "project.applications_closed", project)
        return project_result(db, project)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.post("/projects/{project_id}/cancel", response_model=ProjectRead)
def cancel_project(project_id: UUID, body: RequiredReason, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)

    def action():
        lock_unfinished_work(db, project_id)
        project = read_record(db, Project, project_id, lock=True)
        precondition(request, project)
        if project.status not in CANCELLABLE:
            fail("INVALID_STATE", "A completed, rejected or cancelled project can't be cancelled.")
        # Read again now the project is held, to include anything saved while we waited for it.
        applications, offers, participations, assignments = lock_unfinished_work(db, project_id)

        now = datetime.now(timezone.utc)
        notice = f"The organisation cancelled this project. Reason: {body.explanation}"
        # Someone who accepted an offer was selected, so their application is not marked as turned down.
        selected = set(db.scalars(
            select(Participation.student_user_id).where(Participation.project_id == project_id)
        ))

        for offer in offers:
            expired = ensure_utc(offer.expires_at) <= now
            offer.status = "expired" if expired else "revoked"
            if not expired:
                offer.reason = notice
            offer.row_version += 1
            audit(db, user, request, "offer.expired" if expired else "offer.revoked", offer)
        for application in applications:
            if application.student_user_id in selected:
                continue
            application.status = "rejected"
            application.reason = notice
            application.row_version += 1
            audit(db, user, request, "application.rejected", application, project_cancelled=True)
        for participation in participations:
            participation.status = "cancelled"
            participation.row_version += 1
            audit(db, user, request, "participation.cancelled", participation)
        for assignment in assignments:
            expired = assignment.status == "proposed" and ensure_utc(assignment.expires_at) <= now
            assignment.status = "expired" if expired else "ended"
            if not expired:
                assignment.end_reason = notice
            assignment.row_version += 1
            audit(db, user, request, "mentor.expired" if expired else "mentor.ended", assignment)

        previous = project.status
        project.status = "cancelled"
        project.cancellation_reason = body.explanation
        project.row_version += 1
        audit(db, user, request, "project.cancelled", project, reason=body.explanation, previous_status=previous)
        return project_result(db, project)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))
