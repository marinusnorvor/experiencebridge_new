"""Safety reports: people raise them, administrators handle them."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import select

from app.core.access import Actor, DB, command_response, demonstration_environment, headers, read_record, require_admin
from app.core.commands import audit, execute, precondition
from app.projects.models import Project
from app.safety.models import Report, ReportAction
from app.safety.schemas import (
    ReportActionCreate, ReportCase, ReportCasePage, ReportCreate, ReportStatus, ReportSummary, ReportSummaryPage,
)
from app.safety.service import (
    apply_action, full_case, queue_items, record_opened, report_summary, reported_project, require_case_access,
)

router = APIRouter(tags=["Safety"], dependencies=[Depends(demonstration_environment)])


@router.post("/reports", status_code=201, response_model=ReportSummary)
def create_report(body: ReportCreate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        project = reported_project(db, body, user)
        # The project is always stored, so conflict checks and holds work the same for both kinds of report.
        report = Report(reporter_user_id=user.id, project_id=project.id, participation_id=body.participation_id,
                        category=body.category, severity=body.severity, details=body.details, status="open")
        db.add(report)
        db.flush()
        audit(db, user, request, "report.created", report)
        return report_summary(report, project.title)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"),
        lambda: reported_project(db, body, user), action))


@router.get("/me/reports", response_model=ReportSummaryPage)
def my_reports(response: Response, db: DB, user: Actor):
    response.headers["Cache-Control"] = "no-store, private"
    rows = db.execute(select(Report, Project.title).join(Project, Project.id == Report.project_id)
                      .where(Report.reporter_user_id == user.id).order_by(Report.created_at.desc(), Report.id)).all()
    return {"items": [report_summary(report, title) for report, title in rows], "next_cursor": None}


@router.get("/admin/reports", response_model=ReportCasePage)
def report_queue(response: Response, db: DB, user: Actor, status: Annotated[ReportStatus | None, Query()] = None):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    return {"items": queue_items(db, user, status), "next_cursor": None}


@router.get("/admin/reports/{report_id}", response_model=ReportCase)
def report_case(report_id: UUID, request: Request, response: Response, db: DB, user: Actor):
    report = require_case_access(db, report_id, user)
    record_opened(db, user, request, report)
    headers(response, report)
    return full_case(db, report)


@router.post("/admin/reports/{report_id}/actions", status_code=201, response_model=ReportCase)
def act_on_report(report_id: UUID, body: ReportActionCreate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        report = read_record(db, Report, report_id, lock=True)
        precondition(request, report)
        apply_action(db, report, body.action)
        report.assigned_admin_user_id = report.assigned_admin_user_id or user.id
        report.row_version += 1
        db.add(ReportAction(report_id=report.id, admin_user_id=user.id, action=body.action, explanation=body.explanation))
        audit(db, user, request, "report.action_taken", report, action=body.action)
        return {"id": report.id}

    # The stored receipt holds only the id, so the report text is never copied into the idempotency table.
    execute(db, user, request, body.model_dump(mode="json"), lambda: require_case_access(db, report_id, user), action)
    report = read_record(db, Report, report_id)
    headers(response, report)
    return full_case(db, report)
