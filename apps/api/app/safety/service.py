"""Rules for safety reports: who may raise one, who may work it, and what each reader sees."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import case, or_, select

from app.applications.models import Application, Participation
from app.core.access import membership, read_record, require_admin
from app.core.commands import AuditEvent, audit, fail
from app.identity.models import User
from app.mentorship.models import MentorAssignment
from app.organizations.models import Organization, OrganizationMembership
from app.projects.models import Project
from app.safety.models import Report, ReportAction

# action            allowed from                               report becomes
# triage            open                                       triaged
# investigate       open, triaged, escalated                   investigating
# escalate          open, triaged, investigating               escalated
# resolve           open, triaged, investigating, escalated    resolved
# hold_project      any except resolved, project not on hold   unchanged
# release_project   any, project on hold                       unchanged
# Resolving doesn't lift a hold, so release_project is the one action left after it.
TRANSITIONS = {
    "triage": ({"open"}, "triaged"),
    "investigate": ({"open", "triaged", "escalated"}, "investigating"),
    "escalate": ({"open", "triaged", "investigating"}, "escalated"),
    "resolve": ({"open", "triaged", "investigating", "escalated"}, "resolved"),
}

SEVERITY_ORDER = case({"urgent": 0, "high": 1, "medium": 2, "low": 3}, value=Report.severity)
OPENED_EVENT = "report.opened"


def reported_project(db, body, user):
    """The project behind a new report, or 404 unless the reporter has a real link to it."""
    if body.participation_id:
        part = read_record(db, Participation, body.participation_id)
        project = read_record(db, Project, part.project_id)
        is_mentor = db.scalar(select(MentorAssignment.id).where(
            MentorAssignment.participation_id == part.id, MentorAssignment.mentor_user_id == user.id,
            MentorAssignment.status == "accepted").limit(1))
        linked = part.student_user_id == user.id or is_mentor or membership(db, project.organization_id, user.id)
    else:
        project = read_record(db, Project, body.project_id)
        org = read_record(db, Organization, project.organization_id)
        linked = (
            membership(db, org.id, user.id)
            or db.scalar(select(Application.id).where(
                Application.project_id == project.id, Application.student_user_id == user.id).limit(1))
            or db.scalar(select(Participation.id).where(
                Participation.project_id == project.id, Participation.student_user_id == user.id).limit(1))
            or (project.status == "open" and not project.on_hold and org.verification_status == "verified")
        )
    if not linked:
        fail("NOT_FOUND", "Resource unavailable.", 404)
    return project


def involves(user):
    """True for reports this administrator must stay out of.

    Everyone working on the project counts, and so do past organisation members and mentors:
    leaving a team must not open a case about it.
    """
    return or_(
        Report.reporter_user_id == user.id,
        select(Participation.id).where(
            Participation.project_id == Report.project_id, Participation.student_user_id == user.id).exists(),
        select(MentorAssignment.id).where(
            MentorAssignment.project_id == Report.project_id, MentorAssignment.mentor_user_id == user.id,
            MentorAssignment.status.in_(["accepted", "ended"])).exists(),
        select(Project.id).join(Organization, Organization.id == Project.organization_id).where(
            Project.id == Report.project_id, Organization.created_by_user_id == user.id).exists(),
        select(Project.id).join(
            OrganizationMembership, OrganizationMembership.organization_id == Project.organization_id).where(
            Project.id == Report.project_id, OrganizationMembership.user_id == user.id).exists(),
    )


def require_case_access(db, report_id, user):
    require_admin(user)
    report = read_record(db, Report, report_id)
    if db.scalar(select(Report.id).where(Report.id == report_id, involves(user))):
        fail("FORBIDDEN", "You can't open this case because you're connected to it. "
                          "Another administrator must handle it.", 403)
    return report


def record_opened(db, user, request, report):
    """Reading a case is itself sensitive, so log it, but only once an hour so a refresh doesn't fill the log."""
    db.execute(select(User.id).where(User.id == user.id).with_for_update())  # two tabs loading at once log one event
    recent = db.scalar(select(AuditEvent.id).where(
        AuditEvent.event_type == OPENED_EVENT, AuditEvent.entity_id == report.id,
        AuditEvent.actor_user_id == user.id,
        AuditEvent.created_at > datetime.now(timezone.utc) - timedelta(hours=1)).limit(1))
    if not recent:
        audit(db, user, request, OPENED_EVENT, report)
    db.commit()


def report_summary(report, project_title):
    return {"id": report.id, "created_at": report.created_at, "row_version": report.row_version,
            "project_id": report.project_id, "participation_id": report.participation_id,
            "project_title": project_title, "category": report.category, "severity": report.severity,
            "status": report.status}


def person(user):
    return {"id": user.id, "display_name": user.display_name, "email": user.email}


def queue_items(db, user, status):
    query = (select(Report, Project, Organization.display_name)
             .join(Project, Project.id == Report.project_id)
             .join(Organization, Organization.id == Project.organization_id)
             .where(~involves(user)))
    if status:
        query = query.where(Report.status == status)
    rows = db.execute(query.order_by(SEVERITY_ORDER, Report.created_at, Report.id)).all()
    admin_ids = {report.assigned_admin_user_id for report, *_ in rows if report.assigned_admin_user_id}
    admins = {u.id: person(u) for u in db.scalars(select(User).where(User.id.in_(admin_ids)))} if admin_ids else {}
    # The text and the reporter's name are left blank: they're only shown on the case, where opening is recorded.
    return [{**report_summary(report, project.title), "details": "",
             "reporter": {"id": report.reporter_user_id, "display_name": ""},
             "organization_name": org_name, "project_on_hold": project.on_hold,
             "assigned_admin": admins.get(report.assigned_admin_user_id), "actions": []}
            for report, project, org_name in rows]


def full_case(db, report):
    project = db.get(Project, report.project_id)
    assigned = db.get(User, report.assigned_admin_user_id) if report.assigned_admin_user_id else None
    actions = db.execute(select(ReportAction, User.display_name).join(User, User.id == ReportAction.admin_user_id)
                         .where(ReportAction.report_id == report.id)
                         .order_by(ReportAction.created_at, ReportAction.id)).all()
    return {**report_summary(report, project.title), "details": report.details,
            "reporter": person(db.get(User, report.reporter_user_id)),
            "organization_name": db.get(Organization, project.organization_id).display_name,
            "project_on_hold": project.on_hold, "assigned_admin": person(assigned) if assigned else None,
            "actions": [{"action": a.action, "explanation": a.explanation, "admin_name": name,
                         "created_at": a.created_at} for a, name in actions]}


def apply_action(db, report, action):
    """Move the report, or change the project's hold. Refuses anything outside the table above."""
    if action in TRANSITIONS:
        allowed, next_status = TRANSITIONS[action]
        if report.status not in allowed:
            fail("INVALID_STATE", "This case has already moved past that step. Refresh to see where it is now.")
        report.status = next_status
        return
    hold = action == "hold_project"
    if hold and report.status == "resolved":
        fail("INVALID_STATE", "This case is resolved, so it can't be used to pause the project.")
    project = read_record(db, Project, report.project_id, lock=True)
    if project.on_hold == hold:
        fail("INVALID_STATE", "This project is already paused." if hold else "This project isn't paused.")
    project.on_hold = hold
    project.row_version += 1
