"""Organisation accounts and their verification by an administrator."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select

from app.core.access import (
    Actor,
    DB,
    command_response,
    demonstration_environment,
    headers,
    independent_admin,
    page,
    read_record,
    require_admin,
    require_member,
    serialize,
)
from app.core.commands import audit, execute, fail, precondition
from app.organizations.models import Organization, OrganizationMembership
from app.projects.models import ModerationDecision
from app.projects.schemas import DecisionInput, Empty, OrganizationCreate, OrganizationPage, OrganizationRead, OrganizationUpdate

router = APIRouter(tags=["Supervisor workflow"], dependencies=[Depends(demonstration_environment)])


@router.post("/organizations", status_code=201, response_model=OrganizationRead)
def create_organization(body: OrganizationCreate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        org = Organization(**body.model_dump(), created_by_user_id=user.id)
        db.add(org)
        db.flush()
        db.add(OrganizationMembership(organization_id=org.id, user_id=user.id, role="owner"))
        audit(db, user, request, "organization.created", org, data_origin="synthetic")
        return serialize(org)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), lambda: None, action))


@router.get("/me/organizations", response_model=OrganizationPage)
def my_organizations(response: Response, db: DB, user: Actor):
    response.headers["Cache-Control"] = "no-store, private"
    return page(db.scalars(select(Organization).where(Organization.id.in_(
        select(OrganizationMembership.organization_id).where(
            OrganizationMembership.user_id == user.id, OrganizationMembership.status == "active"
        )
    )).order_by(Organization.created_at.desc())).all())


@router.get("/organizations/{org_id}", response_model=OrganizationRead)
def get_organization(org_id: UUID, response: Response, db: DB, user: Actor):
    require_member(db, org_id, user)
    org = read_record(db, Organization, org_id)
    headers(response, org)
    return serialize(org)


@router.patch("/organizations/{org_id}", response_model=OrganizationRead)
def update_organization(org_id: UUID, body: OrganizationUpdate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        org = read_record(db, Organization, org_id, True)
        precondition(request, org)
        previous_name = org.display_name
        renamed = body.display_name != previous_name
        # Verification attests to who the organisation is, so a new name has to be checked again.
        reverify = renamed and org.verification_status == "verified"
        org.display_name, org.description = body.display_name, body.description
        if reverify:
            org.verification_status = "submitted"
        org.row_version += 1
        audit(db, user, request, "organization.updated", org, reverification_required=reverify,
              **({"previous_name": previous_name, "new_name": body.display_name} if renamed else {}))
        return serialize(org)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"),
        lambda: require_member(db, org_id, user, ["owner"]), action))


@router.post("/organizations/{org_id}/submit-verification", response_model=OrganizationRead)
def submit_organization(org_id: UUID, body: Empty, request: Request, response: Response, db: DB, user: Actor):
    def action():
        org = read_record(db, Organization, org_id, True)
        precondition(request, org)
        if org.verification_status not in {"draft", "changes_requested"}:
            fail("INVALID_STATE", "Only a draft or changes-requested organization can be submitted.")
        org.verification_status = "submitted"
        org.row_version += 1
        audit(db, user, request, "organization.verification_submitted", org)
        return serialize(org)
    return command_response(response, execute(db, user, request, {},
        lambda: require_member(db, org_id, user, ["owner"]), action))


@router.get("/admin/organizations/pending", response_model=OrganizationPage)
def organization_queue(response: Response, db: DB, user: Actor):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    return page(db.scalars(select(Organization).where(Organization.verification_status == "submitted").order_by(Organization.created_at, Organization.id)).all())


@router.post("/admin/organizations/{org_id}/decisions", response_model=OrganizationRead)
def organization_decision(org_id: UUID, body: DecisionInput, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        independent_admin(db, read_record(db, Organization, org_id), user)
    def action():
        org = read_record(db, Organization, org_id, True)
        precondition(request, org)
        if org.verification_status != "submitted" or body.decision not in {"verify", "request_changes", "reject"}:
            fail("INVALID_STATE", "A submitted organization and a valid moderation decision are required.")
        if body.terms_version_id or body.snapshot_hash:
            fail("VALIDATION_ERROR", "Organization decisions do not accept project terms.", 422)
        org.verification_status = {"verify": "verified", "request_changes": "changes_requested", "reject": "rejected"}[body.decision]
        org.row_version += 1
        db.add(ModerationDecision(organization_id=org.id, admin_user_id=user.id,
            decision=body.decision, explanation=body.explanation))
        audit(db, user, request, "organization.verification_decided", org, decision=body.decision)
        return serialize(org)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))
