"""Hermetic (in-memory SQLite) tests for the admin project review flow.

Covers: the admin queue carries the full submission (org profile, reviewer, terms snapshot, planning fields,
earlier decisions); org members see the latest decision and reason; request changes -> edit -> resubmit;
approve publishes; reject never publishes; independence and permission errors are human-readable.
All records are synthetic test fixtures.
"""

import uuid
from datetime import datetime, timezone

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session as DBSession, selectinload, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.commands import AuditEvent, CommandReceipt
from app.core.config import Settings
from app.database.session import get_db
from app.identity.dependencies import get_current_user
from app.identity.models import User, UserRoleGrant
from app.main import create_app
from app.organizations.models import Organization, OrganizationMembership
from app.projects.models import ModerationDecision, Project, TermsVersion

TABLES = [User, UserRoleGrant, AuditEvent, CommandReceipt, Organization, OrganizationMembership,
          TermsVersion, Project, ModerationDecision]


@pytest.fixture
def env():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    for model in TABLES:
        model.__table__.create(engine, checkfirst=True)
    Session = sessionmaker(bind=engine, autocommit=False, autoflush=False)
    now = datetime.now(timezone.utc)
    ids = {}
    with Session() as db:
        for name in ("owner", "admin", "member_admin", "student", "unverified_owner"):
            user = User(id=uuid.uuid4(), identity_issuer="https://auth.experiencebridge.internal",
                        identity_subject=f"{name}-subj", display_name=f"Test {name.replace('_', ' ').title()}",
                        email=f"{name}@example.test", account_status="active", created_at=now, updated_at=now,
                        row_version=1)
            db.add(user)
            ids[name] = user.id
        db.flush()
        for name in ("admin", "member_admin"):
            db.add(UserRoleGrant(id=uuid.uuid4(), user_id=ids[name], role="platform_admin",
                                 granted_by_user_id=ids["admin"], granted_at=now, revoked_at=None))
        org = Organization(display_name="Synthetic Test Org", description="A synthetic organisation used only in tests.",
                           created_by_user_id=ids["owner"], verification_status="verified")
        unverified = Organization(display_name="Unverified Test Org", description="A synthetic organisation, not verified.",
                                  created_by_user_id=ids["unverified_owner"], verification_status="draft")
        db.add_all([org, unverified])
        db.flush()
        db.add_all([
            OrganizationMembership(organization_id=org.id, user_id=ids["owner"], role="owner", status="active"),
            # A platform admin who also belongs to the org must not be able to review its projects.
            OrganizationMembership(organization_id=org.id, user_id=ids["member_admin"], role="reviewer", status="active"),
            OrganizationMembership(organization_id=unverified.id, user_id=ids["unverified_owner"], role="owner", status="active"),
        ])
        db.commit()
        ids["org"], ids["unverified_org"] = org.id, unverified.id

    app = create_app(Settings(app_env="test", neon_branch="test"))

    def override_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_db
    yield app, ids
    engine.dispose()


def act_as(app, user_id):
    def override(db: DBSession = Depends(get_db)):
        return db.scalar(select(User).options(selectinload(User.role_grants)).where(User.id == user_id))
    app.dependency_overrides[get_current_user] = override


def post(client, path, body, version=None):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    return client.post("/api/v1" + path, json=body, headers=headers)


def project_body(reviewer_id, **extra):
    body = {"title": "Synthetic map project", "description": "Build a synthetic campus map for a fictional client.",
            "capacity": 2, "org_reviewer_user_id": str(reviewer_id),
            "scope_in": "An accessible web map with three layers.", "scope_out": "No real location data is collected.",
            "estimated_minutes": 2400, "start_on": "2026-11-10", "due_on": "2026-12-10",
            "milestones": [{"title": "Working map", "acceptance_criteria": ["Keyboard users can reach every layer"],
                            "due_on": "2026-12-01"}]}
    body.update(extra)
    return body


TERMS = {"fee_amount": "900.00", "payment_terms": "Paid by the organisation within 14 days of acceptance.",
         "ip_ownership_terms": "The organisation owns the delivered map; the student may show it in a portfolio.",
         "confidentiality_terms": "No confidential material is shared during this synthetic project.",
         "mentor_plan": "A mentor reviews each milestone submission within five days."}

PLANNING = {"intended_users": "First-year students finding lecture halls.", "success_outcome": "Students find rooms faster.",
            "skills": ["Mapping", "Accessibility"], "difficulty": "Intermediate",
            "eligibility": "Second-year students and above.", "required_evidence": "Repository link and a short demo video."}


def create_and_submit(client, app, ids, **extra):
    act_as(app, ids["owner"])
    org = client.get(f"/api/v1/organizations/{ids['org']}").json()
    created = post(client, f"/organizations/{ids['org']}/projects", project_body(ids["owner"], **extra), org["row_version"])
    assert created.status_code == 201, created.text
    project = created.json()
    terms = post(client, f"/projects/{project['id']}/terms-versions", TERMS, project["row_version"])
    assert terms.status_code == 201, terms.text
    terms = terms.json()
    submitted = post(client, f"/projects/{project['id']}/submit-review", {"terms_version_id": terms["id"]},
                     terms["project_row_version"])
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending_review"
    return submitted.json(), terms


def queue(client, app, ids):
    act_as(app, ids["admin"])
    response = client.get("/api/v1/admin/projects/pending")
    assert response.status_code == 200, response.text
    return response.json()["items"]


def decide(client, item, decision, explanation="Checked scope, pay and ownership terms carefully."):
    return post(client, f"/admin/projects/{item['project']['id']}/decisions", {
        "decision": decision, "explanation": explanation, "terms_version_id": item["terms"]["id"],
        "snapshot_hash": item["terms"]["content_hash"]}, item["project"]["row_version"])


def test_admin_queue_carries_the_full_submission(env):
    app, ids = env
    with TestClient(app) as client:
        project, terms = create_and_submit(client, app, ids, **PLANNING)
        [item] = queue(client, app, ids)
        assert item["project"]["id"] == project["id"]
        assert item["project"]["description"].startswith("Build a synthetic campus map")
        scope = item["project"]["scope"]
        assert scope["scope_in"] and scope["scope_out"] and scope["milestones"][0]["acceptance_criteria"]
        assert scope["estimated_minutes"] == 2400 and scope["start_on"] == "2026-11-10"
        for key, value in PLANNING.items():
            assert scope[key] == value
        assert item["terms"]["content_hash"] == terms["content_hash"]
        assert item["terms"]["snapshot"]["terms"]["ip_ownership_terms"] == TERMS["ip_ownership_terms"]
        assert item["terms"]["snapshot"]["scope"]["skills"] == PLANNING["skills"]
        assert item["organization"] == {"id": str(ids["org"]), "display_name": "Synthetic Test Org",
                                        "description": "A synthetic organisation used only in tests.",
                                        "verification_status": "verified", "created_at": item["organization"]["created_at"]}
        assert item["org_reviewer"]["display_name"] == "Test Owner"
        assert item["org_reviewer"]["email"] == "owner@example.test"
        assert item["moderation_history"] == []


def test_planning_fields_are_optional_and_omitted_when_blank(env):
    app, ids = env
    with TestClient(app) as client:
        create_and_submit(client, app, ids, skills=[], intended_users="")
        [item] = queue(client, app, ids)
        assert "skills" not in item["project"]["scope"] and "intended_users" not in item["project"]["scope"]


def test_changes_requested_then_resubmit_then_approve(env):
    app, ids = env
    with TestClient(app) as client:
        project, _ = create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        changed = decide(client, item, "request_changes", "Please state the payment date explicitly.")
        assert changed.status_code == 200, changed.text
        assert changed.json()["status"] == "changes_requested"
        assert queue(client, app, ids) == []

        # The organisation sees the status and the admin's reason, but not who decided.
        act_as(app, ids["owner"])
        listed = client.get(f"/api/v1/organizations/{ids['org']}/projects").json()["items"][0]
        assert listed["status"] == "changes_requested"
        assert listed["latest_moderation"]["decision"] == "request_changes"
        assert listed["latest_moderation"]["explanation"] == "Please state the payment date explicitly."
        assert "admin_user_id" not in listed["latest_moderation"]
        detail = client.get(f"/api/v1/projects/{project['id']}").json()
        assert detail["latest_moderation"]["explanation"] == "Please state the payment date explicitly."

        # Students never see it while changes are requested.
        act_as(app, ids["student"])
        assert client.get("/api/v1/projects").json()["items"] == []
        assert client.get(f"/api/v1/projects/{project['id']}").status_code == 404

        # Edit -> new terms -> resubmit -> back in the queue with its history.
        act_as(app, ids["owner"])
        current = client.get(f"/api/v1/projects/{project['id']}").json()
        edited = client.patch(f"/api/v1/projects/{project['id']}", json=project_body(ids["owner"], title="Synthetic map project v2"),
                              headers={"If-Match": f'"{current["row_version"]}"'})
        assert edited.status_code == 200, edited.text
        terms = post(client, f"/projects/{project['id']}/terms-versions", TERMS, edited.json()["row_version"]).json()
        resubmitted = post(client, f"/projects/{project['id']}/submit-review", {"terms_version_id": terms["id"]},
                           terms["project_row_version"])
        assert resubmitted.status_code == 200, resubmitted.text
        [item] = queue(client, app, ids)
        assert item["project"]["title"] == "Synthetic map project v2"
        assert item["terms"]["version_no"] == 2
        assert [h["decision"] for h in item["moderation_history"]] == ["request_changes"]

        approved = decide(client, item, "approve")
        assert approved.status_code == 200, approved.text
        assert approved.json()["status"] == "open"
        assert queue(client, app, ids) == []

        act_as(app, ids["student"])
        public = client.get("/api/v1/projects").json()["items"]
        assert [p["id"] for p in public] == [project["id"]]
        assert "latest_moderation" not in public[0]
        assert "latest_moderation" not in client.get(f"/api/v1/projects/{project['id']}").json()


def test_reject_never_publishes(env):
    app, ids = env
    with TestClient(app) as client:
        project, _ = create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        rejected = decide(client, item, "reject", "This work would replace a paid staff role.")
        assert rejected.status_code == 200, rejected.text
        assert rejected.json()["status"] == "rejected"
        assert queue(client, app, ids) == []
        act_as(app, ids["owner"])
        listed = client.get(f"/api/v1/organizations/{ids['org']}/projects").json()["items"][0]
        assert listed["latest_moderation"] == {"decision": "reject", "explanation": "This work would replace a paid staff role.",
                                               "decided_at": listed["latest_moderation"]["decided_at"]}
        act_as(app, ids["student"])
        assert client.get("/api/v1/projects").json()["items"] == []
        assert client.get(f"/api/v1/projects/{project['id']}").status_code == 404


def test_reason_is_required(env):
    app, ids = env
    with TestClient(app) as client:
        create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        for decision in ("request_changes", "reject"):
            assert decide(client, item, decision, "").status_code == 422
            assert decide(client, item, decision, "too short").status_code == 422
        assert len(queue(client, app, ids)) == 1


def test_member_admin_gets_a_human_independence_error(env):
    app, ids = env
    with TestClient(app) as client:
        create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        act_as(app, ids["member_admin"])
        response = decide(client, item, "approve")
        assert response.status_code == 403
        assert response.json()["error"]["message"] == (
            "You can't review this project because your account created its organisation or belongs to it. "
            "Another administrator must review it.")
        assert len(queue(client, app, ids)) == 1


def test_unauthorized_actors_cannot_see_or_decide(env):
    app, ids = env
    with TestClient(app) as client:
        create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        for name in ("student", "owner"):
            act_as(app, ids[name])
            assert client.get("/api/v1/admin/projects/pending").status_code == 403
            assert decide(client, item, "approve").status_code == 403
        act_as(app, ids["student"])
        assert client.get(f"/api/v1/organizations/{ids['org']}/projects").status_code == 404


def test_stale_and_duplicate_decisions_are_refused(env):
    app, ids = env
    with TestClient(app) as client:
        create_and_submit(client, app, ids)
        [item] = queue(client, app, ids)
        assert decide(client, item, "approve").status_code == 200
        again = decide(client, item, "reject", "Second decision on an already decided project.")
        assert again.status_code in (409, 412)


def test_unverified_org_message_has_no_jargon(env):
    app, ids = env
    with TestClient(app) as client:
        act_as(app, ids["unverified_owner"])
        org = client.get(f"/api/v1/organizations/{ids['unverified_org']}").json()
        project = post(client, f"/organizations/{ids['unverified_org']}/projects",
                       project_body(ids["unverified_owner"]), org["row_version"]).json()
        terms = post(client, f"/projects/{project['id']}/terms-versions", TERMS, project["row_version"]).json()
        response = post(client, f"/projects/{project['id']}/submit-review", {"terms_version_id": terms["id"]},
                        terms["project_row_version"])
        assert response.status_code == 409
        message = response.json()["error"]["message"]
        assert "synthetic" not in message.lower()
        assert message == "Your organisation must be verified by an administrator before you can submit projects for review."
