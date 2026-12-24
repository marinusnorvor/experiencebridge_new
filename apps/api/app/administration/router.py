"""Read-only oversight pages for administrators."""

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import func, select

from app.core.access import Actor, DB, demonstration_environment, require_admin, serialize
from app.identity.models import User
from app.organizations.models import Organization
from app.projects.models import Project, TermsVersion
from app.projects.queries import add_published_terms_ids
from app.projects.schemas import (
    AdminApplicationOversightPage,
    AdminParticipationOversightPage,
    AdminProjectPage,
    AdminStats,
    AdminUserOversightPage,
    ApplicationStatus,
    AuditLogPage,
    GlobalRole,
    OrganizationPage,
    OrganizationStatus,
    ParticipationStatus,
    ProjectStatus,
)

router = APIRouter(tags=["Supervisor workflow"], dependencies=[Depends(demonstration_environment)])


@router.get("/admin/stats", response_model=AdminStats)
def admin_stats(response: Response, db: DB, user: Actor):
    """Live aggregate counts read directly from the database (no cached or synthetic values)."""
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"

    from app.applications.models import Application, Offer, Participation
    from app.assessments.models import Submission
    from app.core.commands import AuditEvent
    from app.identity.models import UserRoleGrant
    from app.mentorship.models import MentorProfile

    def breakdown(column, id_column):
        counts = {status: count for status, count in db.execute(select(column, func.count(id_column)).group_by(column)).all()}
        counts["total"] = sum(counts.values())
        return counts

    users = {role: count for role, count in db.execute(
        select(UserRoleGrant.role, func.count(UserRoleGrant.user_id.distinct()))
        .where(UserRoleGrant.revoked_at.is_(None)).group_by(UserRoleGrant.role)
    ).all()}
    users["total"] = db.scalar(select(func.count(User.id))) or 0

    return {
        "organizations": breakdown(Organization.verification_status, Organization.id),
        "projects": breakdown(Project.status, Project.id),
        "mentors": breakdown(MentorProfile.eligibility_status, MentorProfile.id),
        "applications": breakdown(Application.status, Application.id),
        "offers": breakdown(Offer.status, Offer.id),
        "participations": breakdown(Participation.status, Participation.id),
        "submissions": breakdown(Submission.status, Submission.id),
        "users": users,
        "total_audit_events": db.scalar(select(func.count(AuditEvent.id))) or 0,
    }


@router.get("/admin/audit-logs", response_model=AuditLogPage)
def admin_audit_logs(
    response: Response,
    db: DB,
    user: Actor,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    event_type: str | None = Query(None, max_length=80),
):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    from app.core.commands import AuditEvent
    from app.safety.models import Report
    from app.safety.service import involves

    # Who raised a concern is shown only on the case, where opening it is recorded.
    # Administrators connected to a case see none of its events.
    filters = [AuditEvent.event_type != "report.created",
               AuditEvent.entity_id.not_in(select(Report.id).where(involves(user)))]
    if event_type:
        filters.append(AuditEvent.event_type == event_type)
    total = db.scalar(select(func.count(AuditEvent.id)).where(*filters)) or 0
    rows = db.execute(
        select(AuditEvent, User.email, User.display_name)
        .outerjoin(User, AuditEvent.actor_user_id == User.id)
        .where(*filters)
        .order_by(AuditEvent.created_at.desc(), AuditEvent.id)
        .offset(offset).limit(limit)
    ).all()
    items = [{
        "id": event.id, "actor_user_id": event.actor_user_id, "actor_email": email, "actor_name": name,
        "event_type": event.event_type, "entity_id": event.entity_id, "request_id": event.request_id,
        "details": event.details or {}, "created_at": event.created_at, "row_version": event.row_version,
    } for event, email, name in rows]
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/admin/organizations", response_model=OrganizationPage)
def admin_all_organizations(
    response: Response,
    db: DB,
    user: Actor,
    status: OrganizationStatus | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    query = select(Organization)
    if status:
        query = query.where(Organization.verification_status == status)
    records = db.scalars(query.order_by(Organization.created_at.desc(), Organization.id).offset(offset).limit(limit)).all()
    return {"items": [serialize(r) for r in records], "next_cursor": None}


@router.get("/admin/projects", response_model=AdminProjectPage)
def admin_all_projects(
    response: Response,
    db: DB,
    user: Actor,
    status: ProjectStatus | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Every project across lifecycle states. Drafts carry no terms; none are invented."""
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    query = select(Project, Organization.display_name, Organization.verification_status).join(
        Organization, Organization.id == Project.organization_id)
    if status:
        query = query.where(Project.status == status)
    total = db.scalar(select(func.count(Project.id)).where(*( [Project.status == status] if status else []))) or 0
    rows = db.execute(query.order_by(Project.created_at.desc(), Project.id).offset(offset).limit(limit)).all()
    items = []
    for project, org_name, org_status in rows:
        version = project.submitted_terms_version or project.published_terms_version
        terms = db.scalar(select(TermsVersion).where(
            TermsVersion.project_id == project.id, TermsVersion.version_no == version)) if version else None
        data = serialize(project)
        add_published_terms_ids(db, [data], include_submitted=True)
        items.append({"project": data, "terms": serialize(terms) if terms else None,
                      "organization_name": org_name, "organization_verification_status": org_status})
    return {"items": items, "total": total}


@router.get("/admin/oversight/users", response_model=AdminUserOversightPage)
def admin_oversight_users(
    response: Response,
    db: DB,
    user: Actor,
    role: GlobalRole | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    from app.identity.models import UserRoleGrant

    users_query = select(User)
    if role:
        users_query = users_query.where(User.id.in_(select(UserRoleGrant.user_id).where(
            UserRoleGrant.role == role, UserRoleGrant.revoked_at.is_(None))))
    total = db.scalar(select(func.count()).select_from(users_query.subquery())) or 0
    users = db.scalars(users_query.order_by(User.created_at.desc(), User.id).offset(offset).limit(limit)).all()
    items = [{
        "id": u.id, "email": u.email, "display_name": u.display_name, "account_status": u.account_status,
        "roles": [g.role for g in u.role_grants if g.revoked_at is None], "created_at": u.created_at,
    } for u in users]
    return {"items": items, "total": total}


@router.get("/admin/oversight/applications", response_model=AdminApplicationOversightPage)
def admin_oversight_applications(
    response: Response,
    db: DB,
    user: Actor,
    status: ApplicationStatus | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Selection metadata only; motivation text and links stay with the organization review."""
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    from app.applications.models import Application, Offer

    filters = [Application.status == status] if status else []
    total = db.scalar(select(func.count(Application.id)).where(*filters)) or 0
    latest_offer = (select(Offer.status).where(Offer.application_id == Application.id)
                    .order_by(Offer.created_at.desc()).limit(1).correlate(Application).scalar_subquery())
    rows = db.execute(
        select(Application, Project.title, User.email, User.display_name, latest_offer.label("offer_status"))
        .join(Project, Application.project_id == Project.id)
        .join(User, Application.student_user_id == User.id)
        .where(*filters).order_by(Application.created_at.desc(), Application.id).offset(offset).limit(limit)
    ).all()
    items = [{
        "id": a.id, "project_id": a.project_id, "project_title": title, "student_user_id": a.student_user_id,
        "student_email": email, "student_name": name, "status": a.status, "offer_status": offer_status,
        "weekly_minutes_available": a.weekly_minutes_available, "created_at": a.created_at, "row_version": a.row_version,
    } for a, title, email, name, offer_status in rows]
    return {"items": items, "total": total}


@router.get("/admin/oversight/participations", response_model=AdminParticipationOversightPage)
def admin_oversight_participations(
    response: Response,
    db: DB,
    user: Actor,
    status: ParticipationStatus | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Progress metadata only: submission counts by status, never evidence contents."""
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    from app.applications.models import Participation
    from app.assessments.models import Submission

    filters = [Participation.status == status] if status else []
    total = db.scalar(select(func.count(Participation.id)).where(*filters)) or 0
    rows = db.execute(
        select(Participation, Project.title, User.email, User.display_name)
        .join(Project, Participation.project_id == Project.id)
        .join(User, Participation.student_user_id == User.id)
        .where(*filters).order_by(Participation.created_at.desc(), Participation.id).offset(offset).limit(limit)
    ).all()
    ids = [part.id for part, *_ in rows]
    counts: dict = {}
    if ids:
        for pid, sub_status, count in db.execute(
            select(Submission.participation_id, Submission.status, func.count(Submission.id))
            .where(Submission.participation_id.in_(ids)).group_by(Submission.participation_id, Submission.status)
        ).all():
            counts.setdefault(pid, {})[sub_status] = count
    items = [{
        "id": part.id, "project_id": part.project_id, "project_title": title, "student_user_id": part.student_user_id,
        "student_email": email, "student_name": name, "status": part.status, "started_at": part.started_at,
        "submission_counts": counts.get(part.id, {}), "created_at": part.created_at, "row_version": part.row_version,
    } for part, title, email, name in rows]
    return {"items": items, "total": total}
