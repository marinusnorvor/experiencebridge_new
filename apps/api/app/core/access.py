"""Who may do what, and how records are read and returned. Every workflow route uses these."""

from typing import Annotated

from fastapi import Depends
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.commands import fail
from app.database.session import get_db
from app.identity.dependencies import get_active_settings, get_current_user
from app.identity.models import User
from app.identity.service import get_active_role_grants
from app.organizations.models import OrganizationMembership


def demonstration_environment(settings=Depends(get_active_settings)):
    # EB_BUILD_DEMO_WORKFLOWS is an explicit, default-off opt-in approved by the team
    # for the XANIX BUILD judging deployment, which holds synthetic demo data only.
    if getattr(settings, "build_demo_workflows", False) is True:
        return
    if settings.app_env not in {"development", "test"} or settings.neon_branch not in {"development", "test"}:
        fail("FORBIDDEN", "This synthetic supervisor workflow is available only in development/test.", 403)


DB = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


def read_record(db, model, record_id, lock=False):
    query = select(model).where(model.id == record_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    record = db.scalar(query)
    if not record:
        fail("NOT_FOUND", "Resource unavailable.", 404)
    return record


def membership(db, org_id, user_id, roles=None):
    query = select(OrganizationMembership).where(
        OrganizationMembership.organization_id == org_id,
        OrganizationMembership.user_id == user_id, OrganizationMembership.status == "active",
    )
    if roles:
        query = query.where(OrganizationMembership.role.in_(roles))
    return db.scalar(query)


def require_member(db, org_id, user, roles=None):
    if not membership(db, org_id, user.id, roles):
        fail("NOT_FOUND", "Organization unavailable.", 404)


def require_manager(db, project, user):
    require_member(db, project.organization_id, user, ["owner", "project_manager"])
    if project.project_manager_user_id != user.id:
        fail("FORBIDDEN", "This action requires the assigned project manager.", 403)


def require_admin(user):
    if "platform_admin" not in get_active_role_grants(user):
        fail("FORBIDDEN", "An active platform administrator is required.", 403)


def refuse_if_on_hold(project):
    """Call this before the version check, so people get this message and not "refresh and try again".
    It must never hint that a report exists or who made it."""
    if project.on_hold:
        fail("PROJECT_PAUSED", "This project is paused while we look into something. "
                               "You don't need to do anything yet.")


INDEPENDENCE_MESSAGES = {
    "organization": "You can't review this organisation because your account created it or belongs to it. "
                    "Another administrator must review it.",
    "project": "You can't review this project because your account created its organisation or belongs to it. "
               "Another administrator must review it.",
}


def independent_admin(db, org, user, subject="organization"):
    require_admin(user)
    if org.created_by_user_id == user.id or membership(db, org.id, user.id):
        fail("FORBIDDEN", INDEPENDENCE_MESSAGES[subject], 403)


def serialize(record):
    return jsonable_encoder({column.key: getattr(record, column.key) for column in record.__table__.columns})


def headers(response, record):
    response.headers["ETag"] = f'"{record.row_version}"'
    response.headers["Cache-Control"] = "no-store, private"


def command_response(response, result):
    response.headers["ETag"] = f'"{result["row_version"]}"'
    response.headers["Cache-Control"] = "no-store, private"
    return result


def page(records):
    return {"items": [serialize(r) for r in records], "next_cursor": None}
