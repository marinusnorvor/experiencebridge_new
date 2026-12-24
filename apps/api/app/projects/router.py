"""Projects, their terms, and the admin review that publishes them."""

from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select

from app.core.access import (
    Actor,
    DB,
    command_response,
    demonstration_environment,
    headers,
    independent_admin,
    membership,
    page,
    read_record,
    refuse_if_on_hold,
    require_admin,
    require_manager,
    require_member,
    serialize,
)
from app.core.commands import audit, digest, execute, fail, precondition
from app.applications.models import Application
from app.identity.models import User
from app.mentorship.models import MentorAssignment
from app.organizations.models import Organization
from app.projects.models import ModerationDecision, Project, TermsVersion
from app.projects.queries import add_latest_moderation, add_published_terms_ids, moderation_summaries
from app.projects.schemas import (
    DecisionInput,
    Empty,
    OPTIONAL_PLANNING_FIELDS,
    ProjectCreate,
    ProjectPage,
    ProjectRead,
    ProjectReviewPage,
    RequiredReason,
    SubmitProject,
    TermsCreate,
    TermsRead,
)

router = APIRouter(tags=["Supervisor workflow"], dependencies=[Depends(demonstration_environment)])


def project_values(body):
    values = body.model_dump(mode="json")
    for key in OPTIONAL_PLANNING_FIELDS:
        if values.get(key) in (None, "", []):
            values.pop(key, None)
    scope = {k: v for k, v in values.items() if k not in {"title", "description", "capacity", "org_reviewer_user_id"}}
    for milestone in scope["milestones"]:
        milestone["id"] = str(uuid4())
    return scope


def check_reviewer(db, org_id, reviewer_id):
    reviewer = db.get(User, reviewer_id)
    # For the narrow MVP, an owner/manager may review only when explicitly named on the project.
    if not reviewer or reviewer.account_status != "active" or not membership(
        db, org_id, reviewer_id, ["owner", "project_manager", "reviewer"]
    ):
        fail("VALIDATION_ERROR", "Select an active organization member as explicit reviewer.", 422)


@router.post("/organizations/{org_id}/projects", status_code=201, response_model=ProjectRead)
def create_project(org_id: UUID, body: ProjectCreate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        org = read_record(db, Organization, org_id, True)
        precondition(request, org)
        check_reviewer(db, org_id, body.org_reviewer_user_id)
        project = Project(organization_id=org_id, project_manager_user_id=user.id,
            org_reviewer_user_id=body.org_reviewer_user_id, title=body.title,
            description=body.description, capacity=body.capacity, scope=project_values(body))
        db.add(project)
        db.flush()
        audit(db, user, request, "project.created", project, organization_id=str(org_id))
        return serialize(project)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"),
        lambda: require_member(db, org_id, user, ["owner", "project_manager"]), action))


@router.patch("/projects/{project_id}", response_model=ProjectRead)
def edit_project(project_id: UUID, body: ProjectCreate, request: Request, response: Response, db: DB, user: Actor):
    project = read_record(db, Project, project_id)
    require_manager(db, project, user)
    project = read_record(db, Project, project_id, True)
    precondition(request, project)
    if project.status not in {"draft", "changes_requested"}:
        fail("INVALID_STATE", "Published/submitted scope cannot be edited.")
    check_reviewer(db, project.organization_id, body.org_reviewer_user_id)
    project.title, project.description, project.capacity = body.title, body.description, body.capacity
    project.org_reviewer_user_id = body.org_reviewer_user_id
    project.scope = project_values(body)
    project.row_version += 1
    audit(db, user, request, "project.draft_updated", project)
    db.commit()
    headers(response, project)
    return serialize(project)


@router.get("/organizations/{org_id}/projects", response_model=ProjectPage)
def organization_projects(org_id: UUID, response: Response, db: DB, user: Actor):
    require_member(db, org_id, user)
    response.headers["Cache-Control"] = "no-store, private"
    result = page(db.scalars(select(Project).where(Project.organization_id == org_id).order_by(Project.created_at.desc())).all())
    add_published_terms_ids(db, result["items"], include_submitted=True)
    add_latest_moderation(db, result["items"])
    return result


@router.get("/projects", response_model=ProjectPage, response_model_exclude_none=True)
def discover_projects(db: DB, q: str = Query(default="", max_length=100), limit: int = Query(default=20, ge=1, le=100), offset: int = Query(default=0, ge=0)):
    query = select(Project).join(Organization).where(
        Project.status == "open", Project.on_hold.is_(False), Organization.verification_status == "verified")
    if q:
        query = query.where(Project.title.icontains(q, autoescape=True))
    records = db.scalars(query.order_by(Project.created_at.desc(), Project.id).limit(limit + 1).offset(offset)).all()
    items = [public_project(p) for p in records[:limit]]
    add_published_terms_ids(db, items)
    return {"items": items,
            "next_offset": offset + limit if len(records) > limit else None}


def public_project(project):
    return {k: v for k, v in serialize(project).items() if k not in {"project_manager_user_id", "org_reviewer_user_id", "on_hold"}}


def is_public(project, org):
    return project.status == "open" and not project.on_hold and org.verification_status == "verified"


def is_involved(db, project, user_id):
    """Applicants and mentors keep access after a project stops being public."""
    if project.published_terms_version is None:
        return False  # Never published, so nobody outside the organisation can have joined it.
    project_id = project.id
    applied = select(Application.id).where(
        Application.project_id == project_id, Application.student_user_id == user_id)
    mentoring = select(MentorAssignment.id).where(
        MentorAssignment.project_id == project_id, MentorAssignment.mentor_user_id == user_id,
        MentorAssignment.status.in_(["proposed", "accepted", "ended"]))
    return bool(db.scalar(applied.limit(1)) or db.scalar(mentoring.limit(1)))


@router.get("/projects/{project_id}", response_model=ProjectRead, response_model_exclude_none=True)
def get_project(project_id: UUID, response: Response, db: DB, user: Actor):
    project = read_record(db, Project, project_id)
    org = read_record(db, Organization, project.organization_id)
    is_org_member = bool(membership(db, org.id, user.id))
    if is_org_member:
        result = serialize(project)
    elif is_public(project, org) or is_involved(db, project, user.id):
        result = public_project(project)
    else:
        fail("NOT_FOUND", "Project unavailable.", 404)
    add_published_terms_ids(db, [result], include_submitted=is_org_member)
    if is_org_member:
        add_latest_moderation(db, [result])
    headers(response, project)
    return result


@router.post("/projects/{project_id}/terms-versions", status_code=201, response_model=TermsRead)
def create_terms(project_id: UUID, body: TermsCreate, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)
    def action():
        project = read_record(db, Project, project_id, True)
        precondition(request, project)
        if project.status not in {"draft", "changes_requested"}:
            fail("INVALID_STATE", "Terms can only be created before publication review.")
        snapshot = {"title": project.title, "description": project.description, "capacity": project.capacity,
                    "scope": project.scope, "terms": body.model_dump(mode="json"), "data_origin": "synthetic"}
        snapshot["terms"]["fee_amount"] = format(body.fee_amount, ".2f")
        version = (db.scalar(select(func.max(TermsVersion.version_no)).where(TermsVersion.project_id == project_id)) or 0) + 1
        terms = TermsVersion(project_id=project_id, version_no=version, snapshot=snapshot,
                             content_hash=digest(snapshot), created_by_user_id=user.id)
        db.add(terms)
        db.flush()
        project.row_version += 1
        audit(db, user, request, "project.terms_created", project, terms_version_id=str(terms.id), content_hash=terms.content_hash)
        result = serialize(terms)
        result["project_row_version"] = project.row_version
        return result
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.get("/projects/{project_id}/terms-versions/{version_id}", response_model=TermsRead)
def get_terms(project_id: UUID, version_id: UUID, response: Response, db: DB, user: Actor):
    project = read_record(db, Project, project_id)
    terms = read_record(db, TermsVersion, version_id)
    org = read_record(db, Organization, project.organization_id)
    if terms.project_id != project_id or not (membership(db, org.id, user.id) or (
        terms.version_no == project.published_terms_version
        and (is_public(project, org) or is_involved(db, project, user.id))
    )):
        fail("NOT_FOUND", "Terms unavailable.", 404)
    response.headers["Cache-Control"] = "no-store, private"
    return serialize(terms)


@router.post("/projects/{project_id}/submit-review", response_model=ProjectRead)
def submit_project(project_id: UUID, body: SubmitProject, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)
    def action():
        project = read_record(db, Project, project_id, True)
        precondition(request, project)
        if project.status not in {"draft", "changes_requested"}:
            fail("INVALID_STATE", "Only a draft can be submitted.")
        org = read_record(db, Organization, project.organization_id)
        if org.verification_status != "verified":
            fail("ORG_NOT_VERIFIED", "Your organisation must be verified by an administrator before you can submit projects for review.")
        check_reviewer(db, org.id, project.org_reviewer_user_id)
        terms = read_record(db, TermsVersion, body.terms_version_id)
        if terms.project_id != project_id:
            fail("NOT_FOUND", "Terms unavailable.", 404)
        if any(terms.snapshot[k] != getattr(project, k) for k in ("title", "description", "capacity", "scope")):
            fail("TERMS_CHANGED", "Create a new terms snapshot for the edited draft.")
        project.submitted_terms_version = terms.version_no
        project.status = "pending_review"
        project.row_version += 1
        audit(db, user, request, "project.review_submitted", project, terms_version_id=str(terms.id))
        result = serialize(project)
        add_published_terms_ids(db, [result], include_submitted=True)
        return result
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.get("/admin/projects/pending", response_model=ProjectReviewPage)
def project_queue(response: Response, db: DB, user: Actor):
    require_admin(user)
    response.headers["Cache-Control"] = "no-store, private"
    rows = db.execute(select(Project, Organization).join(
        Organization, Organization.id == Project.organization_id
    ).where(Project.status == "pending_review").order_by(Project.created_at, Project.id)).all()
    history = moderation_summaries(db, [p.id for p, _ in rows])
    user_ids = {p.org_reviewer_user_id for p, _ in rows} | {p.project_manager_user_id for p, _ in rows}
    people = {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()} if rows else {}

    def person(user_id):
        found = people.get(user_id)
        return {"id": found.id, "display_name": found.display_name, "email": found.email} if found else None

    items = []
    for p, org in rows:
        terms = db.scalar(select(TermsVersion).where(
            TermsVersion.project_id == p.id, TermsVersion.version_no == p.submitted_terms_version))
        items.append({
            "project": serialize(p), "organization_name": org.display_name,
            "terms": serialize(terms) if terms else None,
            "organization": {"id": org.id, "display_name": org.display_name, "description": org.description,
                             "verification_status": org.verification_status, "created_at": org.created_at},
            "org_reviewer": person(p.org_reviewer_user_id), "project_manager": person(p.project_manager_user_id),
            "moderation_history": history.get(str(p.id), []),
        })
    return {"items": items, "next_cursor": None}


@router.post("/admin/projects/{project_id}/decisions", response_model=ProjectRead)
def project_decision(project_id: UUID, body: DecisionInput, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        project = read_record(db, Project, project_id)
        independent_admin(db, read_record(db, Organization, project.organization_id), user, "project")
    def action():
        project = read_record(db, Project, project_id, True)
        precondition(request, project)
        if project.status != "pending_review" or body.decision not in {"approve", "request_changes", "reject"}:
            fail("INVALID_STATE", "A pending project and valid moderation decision are required.")
        terms = db.scalar(select(TermsVersion).where(TermsVersion.project_id == project_id,
                         TermsVersion.version_no == project.submitted_terms_version))
        if not terms or terms.id != body.terms_version_id or terms.content_hash != body.snapshot_hash:
            fail("TERMS_CHANGED", "Review the exact submitted terms and hash.")
        org = read_record(db, Organization, project.organization_id)
        if org.verification_status != "verified":
            fail("ORG_NOT_VERIFIED", "This organisation isn't verified yet. Verify the organisation before deciding on its projects.")
        check_reviewer(db, org.id, project.org_reviewer_user_id)
        if body.decision == "approve":
            project.published_terms_version = terms.version_no
        project.status = {"approve": "open", "request_changes": "changes_requested", "reject": "rejected"}[body.decision]
        project.row_version += 1
        db.add(ModerationDecision(project_id=project_id, terms_version_id=terms.id, admin_user_id=user.id,
                                 decision=body.decision, explanation=body.explanation))
        audit(db, user, request, "project.moderation_decided", project, decision=body.decision, terms_version_id=str(terms.id))
        result = serialize(project)
        add_published_terms_ids(db, [result], include_submitted=True)
        return result
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.post("/projects/{project_id}/start", response_model=ProjectRead)
def start_project(project_id: UUID, body: Empty, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)

    def action():
        from datetime import datetime, timezone
        from app.applications.models import Offer, Participation
        from app.applications.router import ensure_utc
        from app.mentorship.models import MentorAssignment

        project = read_record(db, Project, project_id, lock=True)
        refuse_if_on_hold(project)
        precondition(request, project)
        if project.status not in {"open", "closed_to_applications"}:
            fail("INVALID_STATE", f"Project in status {project.status} cannot be started.")

        now = datetime.now(timezone.utc)
        live_offers = db.scalars(
            select(Offer).where(
                Offer.project_id == project.id,
                Offer.status == "offered",
            )
        ).all()
        for off in live_offers:
            if ensure_utc(off.expires_at) <= now:
                off.status = "expired"
                off.row_version += 1
            else:
                fail("INVALID_STATE", "All outstanding offers must be resolved or expired before starting.")

        active_participations = db.scalars(
            select(Participation).where(
                Participation.project_id == project.id,
                Participation.status == "active",
            )
        ).all()
        if not active_participations:
            fail("INVALID_STATE", "Project requires at least one active participant to start.")

        for part in active_participations:
            accepted_assignment = db.scalar(
                select(MentorAssignment).where(
                    MentorAssignment.participation_id == part.id,
                    MentorAssignment.status == "accepted",
                )
            )
            if not accepted_assignment:
                fail("MENTOR_REQUIRED", "Participant does not have an accepted mentor assignment.")
            from app.mentorship.router import require_eligible_mentor
            require_eligible_mentor(db, project, part.student_user_id, accepted_assignment.mentor_user_id)
            part.started_at = now
            part.row_version += 1

        project.status = "in_progress"
        project.row_version += 1
        audit(db, user, request, "project.started", project)
        return serialize(project)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))


@router.post("/projects/{project_id}/complete", response_model=ProjectRead)
def complete_project(project_id: UUID, body: RequiredReason, request: Request, response: Response, db: DB, user: Actor):
    def authorize():
        require_manager(db, read_record(db, Project, project_id), user)

    def action():
        from app.applications.models import Participation

        project = read_record(db, Project, project_id, lock=True)
        refuse_if_on_hold(project)
        precondition(request, project)
        if project.status != "in_progress":
            fail("INVALID_STATE", "Only an in-progress project can be completed.")

        participations = db.scalars(select(Participation).where(Participation.project_id == project.id)).all()
        if not participations:
            fail("INVALID_STATE", "Project has no participations.")

        completed_count = sum(1 for p in participations if p.status == "completed")
        if completed_count == 0:
            fail("COMPLETION_BLOCKED", "At least one participant must have successfully completed.")

        unterminated = [p for p in participations if p.status in {"active", "under_review"}]
        if unterminated:
            fail("COMPLETION_BLOCKED", "All participations must be terminal (completed, partially_completed, withdrawn, or cancelled).")

        project.status = "completed"
        project.row_version += 1
        audit(db, user, request, "project.completed", project, reason=body.explanation)
        return serialize(project)

    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), authorize, action))
