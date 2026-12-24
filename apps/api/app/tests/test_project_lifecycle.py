"""Editing an organisation, closing a project to new applications, and cancelling it."""

import sys
import threading
import uuid
from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

import app.projects.lifecycle as lifecycle
from app.applications.models import Application, Offer, Participation, TermsAcceptance
from app.applications.schemas import CONSENT_VERSION
from app.core.commands import AuditEvent
from app.core.config import Settings, normalize_sqlalchemy_postgres_url
from app.database.base import Base
from app.database.session import get_db
from app.identity.auth_config import AuthConfig
from app.identity.auth_email import DevelopmentMailer
from app.identity.models import UserRoleGrant
from app.main import create_app
from app.mentorship.models import MentorAssignment
from app.organizations.models import Organization, OrganizationMembership
from app.projects.models import Project, TermsVersion
from app.tests.auth_workflow_helpers import staging_workflow, register_actor, ORIGIN
from app.tests.database_guard import LOCAL_HOSTS, database_url
from app.tests.test_supervisor_applications import application_body, open_project
from app.tests.test_supervisor_mentorship_assessments import setup_approved_mentor
from app.tests.test_supervisor_projects import actor, draft_project, post, verified_organization

ACTORS = ("owner", "admin", "student", "student1", "student2", "mentor", "outsider")
REASON = {"explanation": "The programme funding for this work has ended."}


def add_actors(client, sessions):
    actors = {name: register_actor(client, name) for name in ACTORS}
    with sessions() as db:
        db.add(UserRoleGrant(user_id=UUID(actors["admin"]["id"]), role="platform_admin", reason="Synthetic test administrator"))
        db.commit()
    return actors


@pytest.fixture
def workflow(staging_workflow):
    sessions, make_app = staging_workflow
    with TestClient(make_app(), base_url=ORIGIN) as client:
        yield client, add_actors(client, sessions), sessions, make_app


def patch(client, path, body, version=None, key=None):
    headers = {"Idempotency-Key": key or str(uuid.uuid4())}
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    return client.patch("/api/v1" + path, json=body, headers=headers)


def get(client, path):
    return client.get("/api/v1" + path)


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def refused(response, status, code=None):
    assert response.status_code == status, response.text
    if code:
        assert response.json()["error"]["code"] == code, response.text
    return response.json()["error"]["message"]


def current(sessions, model, record_id):
    with sessions() as db:
        return db.get(model, UUID(str(record_id)))


def add_member(sessions, org, user, role):
    with sessions() as db:
        db.add(OrganizationMembership(organization_id=UUID(org["id"]), user_id=UUID(user["id"]), role=role))
        db.commit()


def apply(workflow, name, project, terms):
    client, actors, sessions, _ = workflow
    actor(client, actors, name)
    version = current(sessions, Project, project["id"]).row_version
    return ok(post(client, f'/projects/{project["id"]}/applications', application_body(terms["id"]), version), 201)


def offer_to(workflow, application, terms):
    client, actors, *_ = workflow
    actor(client, actors, "owner")
    expires = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    return ok(post(client, f'/applications/{application["id"]}/offer',
                   {"terms_version_id": terms["id"], "expires_at": expires}, application["row_version"]), 201)


def consent(terms):
    return {"terms_version_id": terms["id"], "terms_hash": terms["content_hash"],
            "consent_statement_version": CONSENT_VERSION, "explicitly_accepted": True}


def accept(workflow, name, offer, terms):
    client, actors, *_ = workflow
    actor(client, actors, name)
    return ok(post(client, f'/offers/{offer["id"]}/accept', consent(terms), offer["row_version"]), 201)


def propose_mentor(workflow, part):
    client, actors, *_ = workflow
    actor(client, actors, "owner")
    expires = (datetime.now(timezone.utc) + timedelta(days=5)).isoformat()
    return ok(post(client, f'/participations/{part["id"]}/mentor-assignments',
                   {"mentor_user_id": actors["mentor"]["id"], "context": "Supervising the milestone deliverable.",
                    "expires_at": expires}, part["row_version"]), 201)


# ---------- organisation profile ----------


def test_owner_edits_profile_and_renaming_a_verified_organisation_needs_checking_again(workflow):
    client, actors, sessions, _ = workflow
    org = verified_organization(workflow)
    path = f'/organizations/{org["id"]}'
    actor(client, actors, "owner")

    body = {"display_name": org["display_name"], "description": "A new synthetic description of the organisation."}
    key = str(uuid.uuid4())
    described = ok(patch(client, path, body, org["row_version"], key))
    assert (described["verification_status"], described["description"]) == ("verified", body["description"])
    assert ok(patch(client, path, body, org["row_version"], key)) == described
    refused(patch(client, path, body, org["row_version"]), 412, "STALE_VERSION")
    refused(patch(client, path, body), 428)

    renamed = ok(patch(client, path, {**body, "display_name": "Synthetic renamed org"}, described["row_version"]))
    assert renamed["verification_status"] == "submitted"
    again = ok(patch(client, path, {**body, "display_name": "Synthetic renamed again"}, renamed["row_version"]))
    assert again["verification_status"] == "submitted"

    with sessions() as db:
        events = db.scalars(select(AuditEvent).where(AuditEvent.entity_id == UUID(org["id"]),
                                                     AuditEvent.event_type == "organization.updated")).all()
        assert len(events) == 3
        assert sum(e.details["reverification_required"] for e in events) == 1

    actor(client, actors, "admin")
    verified = ok(post(client, f"/admin{path}/decisions",
                       {"decision": "verify", "explanation": "Checked the new synthetic name."}, again["row_version"]))
    assert verified["verification_status"] == "verified"


def test_only_an_active_owner_can_edit_the_profile(workflow):
    client, actors, sessions, _ = workflow
    org = verified_organization(workflow)
    body = {"display_name": "Taken over", "description": "Someone else trying to change this profile."}
    add_member(sessions, org, actors["student1"], "project_manager")
    for name in ("student1", "outsider", "admin"):
        actor(client, actors, name)
        refused(patch(client, f'/organizations/{org["id"]}', body, org["row_version"]), 404)
    assert current(sessions, Organization, org["id"]).display_name == org["display_name"]


def test_students_cannot_apply_while_the_organisation_is_checked_again(workflow):
    client, actors, _, _ = workflow
    org, project, terms = open_project(workflow)
    path = f'/projects/{project["id"]}/applications'
    actor(client, actors, "owner")
    profile = {"display_name": "Synthetic renamed org", "description": "A synthetic organisation with a new name."}
    ok(patch(client, f'/organizations/{org["id"]}', profile, org["row_version"]))
    actor(client, actors, "student")
    assert "checked again" in refused(post(client, path, application_body(terms["id"]), project["row_version"]), 409, "INVALID_STATE")


# ---------- closing to new applications ----------


def test_closed_project_keeps_existing_applications_working_through_to_the_start(workflow):
    client, actors, sessions, _ = workflow
    _, project, terms = open_project(workflow, capacity=1)
    application = apply(workflow, "student", project, terms)
    version = current(sessions, Project, project["id"]).row_version
    path = f'/projects/{project["id"]}'

    actor(client, actors, "owner")
    key = str(uuid.uuid4())
    refused(post(client, f"{path}/close-applications", {}, version - 1), 412, "STALE_VERSION")
    closed = ok(post(client, f"{path}/close-applications", {}, version, key))
    assert closed["status"] == "closed_to_applications"
    assert ok(post(client, f"{path}/close-applications", {}, version, key)) == closed
    refused(post(client, f"{path}/close-applications", {}, closed["row_version"]), 409, "INVALID_STATE")
    assert ok(get(client, f'/organizations/{closed["organization_id"]}/projects'))["items"][0]["status"] == closed["status"]

    actor(client, actors, "student2")
    assert ok(get(client, "/projects"))["items"] == []
    refused(get(client, path), 404)
    # Even with a stale page, the student is told the reason.
    message = refused(post(client, f"{path}/applications", application_body(terms["id"]), version), 409, "INVALID_STATE")
    assert "closed to new applications" in message

    actor(client, actors, "student")
    seen = ok(get(client, path))
    assert seen["status"] == "closed_to_applications" and "project_manager_user_id" not in seen
    ok(get(client, f'{path}/terms-versions/{terms["id"]}'))

    offer = offer_to(workflow, application, terms)
    part = accept(workflow, "student", offer, terms)
    setup_approved_mentor(workflow)
    assignment = propose_mentor(workflow, part)
    actor(client, actors, "mentor")
    assert ok(get(client, path))["status"] == "closed_to_applications"
    ok(post(client, f'/mentor-assignments/{assignment["id"]}/accept',
            {"conflict_declared": False, "confidentiality_acknowledged": True}, assignment["row_version"]))
    actor(client, actors, "owner")
    assert ok(post(client, f"{path}/start", {}, closed["row_version"]))["status"] == "in_progress"


def test_only_the_assigned_manager_can_close_or_cancel(workflow):
    client, actors, sessions, _ = workflow
    org, project, _ = open_project(workflow)
    add_member(sessions, org, actors["student1"], "owner")
    for name, status in (("student1", 403), ("outsider", 404), ("admin", 404)):
        actor(client, actors, name)
        for command, body in (("close-applications", {}), ("cancel", REASON)):
            refused(post(client, f'/projects/{project["id"]}/{command}', body, project["row_version"]), status)
    assert current(sessions, Project, project["id"]).status == "open"


# ---------- cancelling ----------


def test_cancelling_ends_unfinished_work_and_keeps_the_records(workflow):
    client, actors, sessions, _ = workflow
    _, project, terms = open_project(workflow, capacity=2)
    path = f'/projects/{project["id"]}'
    accepted = apply(workflow, "student", project, terms)
    offered = apply(workflow, "student1", project, terms)
    waiting = apply(workflow, "student2", project, terms)
    part = accept(workflow, "student", offer_to(workflow, accepted, terms), terms)
    live_offer = offer_to(workflow, offered, terms)
    setup_approved_mentor(workflow)
    assignment = propose_mentor(workflow, part)
    version = current(sessions, Project, project["id"]).row_version

    actor(client, actors, "owner")
    refused(post(client, f"{path}/cancel", {"explanation": "too short"}, version), 422)
    refused(post(client, f"{path}/cancel", REASON, version - 1), 412, "STALE_VERSION")
    assert current(sessions, Participation, part["id"]).status == "active"
    key = str(uuid.uuid4())
    cancelled = ok(post(client, f"{path}/cancel", REASON, version, key))
    assert (cancelled["status"], cancelled["cancellation_reason"]) == ("cancelled", REASON["explanation"])
    assert ok(post(client, f"{path}/cancel", REASON, version, key)) == cancelled
    refused(post(client, f"{path}/cancel", REASON, cancelled["row_version"]), 409, "INVALID_STATE")

    assert current(sessions, Participation, part["id"]).status == "cancelled"
    assert current(sessions, Offer, live_offer["id"]).status == "revoked"
    assert current(sessions, Application, waiting["id"]).status == "rejected"
    assert current(sessions, Application, offered["id"]).status == "rejected"
    # The selected student was not turned down.
    assert current(sessions, Application, accepted["id"]).status == "offered"
    ended = current(sessions, MentorAssignment, assignment["id"])
    assert ended.status == "ended" and REASON["explanation"] in ended.end_reason
    with sessions() as db:
        assert db.scalar(select(func.count(TermsVersion.id)).where(TermsVersion.project_id == UUID(project["id"]))) == 1
        assert db.scalar(select(func.count(TermsAcceptance.id)).where(TermsAcceptance.participation_id == UUID(part["id"]))) == 1

    for name in ("student", "student1", "student2", "mentor"):
        actor(client, actors, name)
        assert ok(get(client, path))["cancellation_reason"] == REASON["explanation"]
    actor(client, actors, "outsider")
    refused(get(client, path), 404)
    assert ok(get(client, "/projects"))["items"] == []
    assert "cancelled" in refused(post(client, f"{path}/applications", application_body(terms["id"]), version), 409)


@pytest.mark.parametrize("status", ["draft", "changes_requested", "pending_review", "open",
                                    "closed_to_applications", "in_progress", "completed", "rejected"])
def test_which_projects_can_be_cancelled(workflow, status):
    client, actors, sessions, _ = workflow
    _, project = draft_project(workflow)
    with sessions() as db:
        db.get(Project, UUID(project["id"])).status = status
        db.commit()
    actor(client, actors, "owner")
    response = post(client, f'/projects/{project["id"]}/cancel', REASON, project["row_version"])
    if status in {"completed", "rejected"}:
        refused(response, 409, "INVALID_STATE")
    else:
        assert ok(response)["status"] == "cancelled"


# ---------- accepting and cancelling at the same moment ----------


@pytest.fixture
def committed_workflow():
    """Separate connections that really commit, in a throwaway database, so row locks behave as in use."""
    url = make_url(normalize_sqlalchemy_postgres_url(database_url()))
    if url.host not in LOCAL_HOSTS:
        pytest.skip("Needs a local Postgres that can create databases")
    name = f"eb_lifecycle_{uuid.uuid4().hex[:12]}"
    server = create_engine(url, poolclass=NullPool, isolation_level="AUTOCOMMIT")
    with server.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    engine = create_engine(url.set(database=name), poolclass=NullPool, hide_parameters=True)
    try:
        Base.metadata.create_all(engine)
        sessions = sessionmaker(bind=engine, expire_on_commit=False)

        def database():
            with sessions() as db:
                yield db

        def make_app():
            app = create_app(Settings(_env_file=None, APP_ENV="test", NEON_BRANCH="test"))
            app.state.auth_config = AuthConfig("test", ORIGIN, "https://identity.example.invalid", "synthetic-secret-32-bytes-minimum", None, None)
            app.state.auth_mailer = DevelopmentMailer()
            app.state.test_sessions = sessions
            app.dependency_overrides[get_db] = database
            return app

        with TestClient(make_app(), base_url=ORIGIN) as client:
            yield client, add_actors(client, sessions), sessions, make_app
    finally:
        engine.dispose()
        with server.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        server.dispose()


@pytest.mark.parametrize("first", ["accept", "cancel"])
def test_accepting_while_cancelling_never_leaves_an_active_participation(committed_workflow, monkeypatch, first):
    client, actors, sessions, make_app = committed_workflow
    _, project, terms = open_project(committed_workflow)
    offer = offer_to(committed_workflow, apply(committed_workflow, "student", project, terms), terms)
    version = current(sessions, Project, project["id"]).row_version

    holding, release = threading.Event(), threading.Event()
    # The package exports its router under the module's own name, so look the module up directly.
    module, name = (sys.modules["app.applications.router"], "check_capacity") if first == "accept" else (lifecycle, "project_result")
    original = getattr(module, name)

    def pause(*args, **kwargs):
        # Stops the first request while it holds its row locks and has not yet committed.
        holding.set()
        assert release.wait(20)
        return original(*args, **kwargs)

    monkeypatch.setattr(module, name, pause)
    results = {}
    with TestClient(make_app(), base_url=ORIGIN) as other:
        actor(client, actors, "student")
        actor(other, actors, "owner")
        requests = {
            "accept": lambda: post(client, f'/offers/{offer["id"]}/accept', consent(terms), offer["row_version"]),
            "cancel": lambda: post(other, f'/projects/{project["id"]}/cancel', REASON, version),
        }
        second = "cancel" if first == "accept" else "accept"
        threads = {key: threading.Thread(target=lambda key=key: results.update({key: requests[key]()})) for key in requests}
        threads[first].start()
        assert holding.wait(20)
        threads[second].start()
        threads[second].join(1)
        assert threads[second].is_alive(), "the second request should wait for the first"
        release.set()
        for thread in threads.values():
            thread.join(30)

    assert results["cancel"].status_code == 200, results["cancel"].text
    with sessions() as db:
        statuses = list(db.scalars(select(Participation.status).where(Participation.project_id == UUID(project["id"]))))
    if first == "accept":
        assert results["accept"].status_code == 201, results["accept"].text
        assert statuses == ["cancelled"]
    else:
        refused(results["accept"], 412, "STALE_VERSION")
        assert statuses == []
