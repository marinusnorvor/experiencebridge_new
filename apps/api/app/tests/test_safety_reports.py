"""Safety reports, project holds and changing your own display name. All records are synthetic."""

import json
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.applications.models import Participation
from app.applications.schemas import CONSENT_VERSION
from app.core.commands import AuditEvent, CommandReceipt
from app.identity.models import User, UserRoleGrant
from app.mentorship.models import MentorAssignment
from app.organizations.models import OrganizationMembership
from app.projects.models import Project
from app.safety.models import Report, ReportAction
from app.tests.auth_workflow_helpers import ORIGIN, register_actor, staging_workflow  # noqa: F401
from app.tests.test_supervisor_applications import application_body, open_project
from app.tests.test_supervisor_projects import actor, draft_project, post

DETAILS = "ZEBRA-MARKER: I was asked to do things well outside the agreed synthetic scope."
REASON = "OKAPI-MARKER: looked at the synthetic record."
PAUSED = "This project is paused while we look into something. You don't need to do anything yet."
NAMES = ("owner", "admin", "admin2", "student1", "student2", "mentor", "outsider")


@pytest.fixture
def workflow(staging_workflow):  # noqa: F811
    sessions, make_app = staging_workflow
    with TestClient(make_app(), base_url=ORIGIN) as client:
        actors = {name: register_actor(client, name) for name in NAMES}
        with sessions() as db:
            for name in ("admin", "admin2"):
                db.add(UserRoleGrant(user_id=UUID(actors[name]["id"]), role="platform_admin", reason="Synthetic test administrator"))
            db.commit()
        yield client, actors, sessions, make_app


def report_body(**changes):
    return {"category": "unfair_work", "severity": "medium", "details": DETAILS, **changes}


def make_offer(workflow, project, terms, name="student1"):
    client, actors, *_ = workflow
    actor(client, actors, name)
    application = post(client, f'/projects/{project["id"]}/applications', application_body(terms["id"]), project["row_version"])
    assert application.status_code == 201, application.text
    actor(client, actors, "owner")
    offer = post(client, f'/applications/{application.json()["id"]}/offer', {
        "terms_version_id": terms["id"],
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()}, application.json()["row_version"])
    assert offer.status_code == 201, offer.text
    return application.json(), offer.json()


def accept(client, offer, terms):
    return post(client, f'/offers/{offer["id"]}/accept', {
        "terms_version_id": terms["id"], "terms_hash": terms["content_hash"],
        "consent_statement_version": CONSENT_VERSION, "explicitly_accepted": True}, offer["row_version"])


def active_participation(workflow, project, terms):
    """student1 takes part, with "mentor" as the accepted mentor."""
    client, actors, sessions, _ = workflow
    _, offer = make_offer(workflow, project, terms)
    actor(client, actors, "student1")
    part = accept(client, offer, terms)
    assert part.status_code == 201, part.text
    with sessions() as db:
        db.add(MentorAssignment(participation_id=UUID(part.json()["id"]), project_id=UUID(project["id"]),
                                mentor_user_id=UUID(actors["mentor"]["id"]), proposer_user_id=UUID(actors["owner"]["id"]),
                                context="Synthetic mentoring.", status="accepted",
                                expires_at=datetime.now(timezone.utc) + timedelta(days=7)))
        db.commit()
    return part.json()


def send_report(workflow, name, **body):
    client, actors, *_ = workflow
    actor(client, actors, name)
    return post(client, "/reports", report_body(**body))


def act(client, report, action, version=None, key=None):
    return post(client, f'/admin/reports/{report["id"]}/actions', {"action": action, "explanation": REASON},
                version or report["row_version"], key)


def test_only_people_with_a_link_can_report(workflow):
    client, actors, sessions, _ = workflow
    _, project, terms = open_project(workflow, capacity=2)
    part = active_participation(workflow, project, terms)

    for name in ("student1", "mentor", "owner"):
        sent = send_report(workflow, name, participation_id=part["id"])
        assert sent.status_code == 201, (name, sent.text)
        assert sent.json()["status"] == "open"
        assert "ZEBRA" not in sent.text
    for name in ("student2", "outsider", "admin"):
        assert send_report(workflow, name, participation_id=part["id"]).status_code == 404
    assert send_report(workflow, "student1", participation_id=str(uuid4())).status_code == 404

    # An open project is public, so any signed-in person can report it. Once it closes, only linked people can.
    assert send_report(workflow, "outsider", project_id=project["id"]).status_code == 201
    with sessions() as db:
        db.get(Project, UUID(project["id"])).status = "in_progress"
        db.commit()
    assert send_report(workflow, "outsider", project_id=project["id"]).status_code == 404
    assert send_report(workflow, "student1", project_id=project["id"]).status_code == 201
    assert send_report(workflow, "owner", project_id=project["id"]).status_code == 201


def test_a_draft_project_is_hidden_from_outsiders(workflow):
    _, draft = draft_project(workflow)
    assert send_report(workflow, "outsider", project_id=draft["id"]).status_code == 404


def test_invalid_and_repeated_reports(workflow):
    client, actors, sessions, _ = workflow
    _, project, _ = open_project(workflow)
    actor(client, actors, "outsider")
    for body in (report_body(), report_body(project_id=project["id"], participation_id=str(uuid4())),
                 report_body(project_id=project["id"], details="ZEBRA short"),
                 report_body(project_id=project["id"], severity="ZEBRA")):
        refused = post(client, "/reports", body)
        assert refused.status_code == 422
        assert "ZEBRA" not in refused.text
    key = str(uuid4())
    first = post(client, "/reports", report_body(project_id=project["id"]), key=key)
    again = post(client, "/reports", report_body(project_id=project["id"]), key=key)
    assert first.status_code == again.status_code == 201
    assert first.json() == again.json()
    with sessions() as db:
        assert len(db.scalars(select(Report)).all()) == 1


def test_report_text_stays_out_of_audit_receipts_and_the_reporters_list(workflow):
    client, actors, sessions, _ = workflow
    _, project, _ = open_project(workflow)
    report = send_report(workflow, "outsider", project_id=project["id"]).json()
    actor(client, actors, "admin")
    assert client.get(f'/api/v1/admin/reports/{report["id"]}').json()["details"] == DETAILS
    assert act(client, report, "triage").status_code == 201

    actor(client, actors, "outsider")
    mine = client.get("/api/v1/me/reports")
    [item] = mine.json()["items"]
    assert (item["status"], item["project_title"]) == ("triaged", project["title"])
    assert set(item) == {"id", "created_at", "row_version", "project_id", "participation_id", "project_title",
                         "category", "severity", "status"}
    assert "MARKER" not in mine.text and "Synthetic admin" not in mine.text
    assert "no-store" in mine.headers["Cache-Control"]
    actor(client, actors, "student1")
    assert client.get("/api/v1/me/reports").json()["items"] == []

    with sessions() as db:
        stored = [e.details for e in db.scalars(select(AuditEvent))] + [r.response_body for r in db.scalars(select(CommandReceipt))]
        assert "MARKER" not in json.dumps(stored)
        events = db.scalars(select(AuditEvent).where(AuditEvent.entity_id == UUID(report["id"]))).all()
        assert {e.event_type: e.details for e in events} == {
            "report.created": {}, "report.opened": {}, "report.action_taken": {"action": "triage"}}


def test_queue_order_and_filters(workflow):
    client, actors, *_ = workflow
    _, project, _ = open_project(workflow)
    ids = {}
    for severity in ("low", "urgent", "medium", "high"):
        ids[severity] = send_report(workflow, "outsider", project_id=project["id"], severity=severity).json()["id"]
    later = send_report(workflow, "student1", project_id=project["id"], severity="urgent").json()["id"]
    for name in ("outsider", "owner", "student1"):
        actor(client, actors, name)
        assert client.get("/api/v1/admin/reports").status_code == 403
        assert client.get(f'/api/v1/admin/reports/{later}').status_code == 403
        assert act(client, {"id": later, "row_version": 1}, "triage").status_code == 403
    actor(client, actors, "admin")
    queue = client.get("/api/v1/admin/reports")
    assert [r["id"] for r in queue.json()["items"]] == [ids["urgent"], later, ids["high"], ids["medium"], ids["low"]]
    # Reading the queue isn't recorded, so it must not carry the text or the reporter's name.
    assert "MARKER" not in queue.text and "Synthetic outsider" not in queue.text
    assert client.get("/api/v1/admin/reports?status=resolved").json()["items"] == []
    assert client.get(f'/api/v1/admin/reports/{uuid4()}').status_code == 404


@pytest.mark.parametrize("link", ["reporter", "student", "mentor", "former_mentor", "member", "former_member"])
def test_a_connected_admin_is_kept_out(workflow, link):
    client, actors, sessions, _ = workflow
    org, project, terms = open_project(workflow)
    part = active_participation(workflow, project, terms)
    if link == "reporter":
        report = send_report(workflow, "admin2", project_id=project["id"]).json()
    else:
        report = send_report(workflow, "student1", participation_id=part["id"]).json()
        admin_id = UUID(actors["admin2"]["id"])
        with sessions() as db:
            if link == "student":
                db.get(Participation, UUID(part["id"])).student_user_id = admin_id
            elif "mentor" in link:
                assignment = db.scalar(select(MentorAssignment))
                assignment.mentor_user_id = admin_id
                assignment.status = "ended" if link == "former_mentor" else "accepted"
            else:
                db.add(OrganizationMembership(organization_id=UUID(org["id"]), user_id=admin_id, role="reviewer",
                                              status="removed" if link == "former_member" else "active"))
            db.commit()
    actor(client, actors, "admin2")
    assert client.get("/api/v1/admin/reports").json()["items"] == []
    blocked = client.get(f'/api/v1/admin/reports/{report["id"]}')
    assert blocked.status_code == 403
    assert "Another administrator" in blocked.json()["error"]["message"] and "ZEBRA" not in blocked.text
    assert act(client, report, "resolve").status_code == 403
    actor(client, actors, "admin")
    assert len(client.get("/api/v1/admin/reports").json()["items"]) == 1


def test_opening_a_case_is_recorded_once_an_hour(workflow):
    client, actors, sessions, _ = workflow
    _, project, _ = open_project(workflow)
    report = send_report(workflow, "outsider", project_id=project["id"]).json()

    def opened():
        with sessions() as db:
            return db.scalars(select(AuditEvent).where(AuditEvent.event_type == "report.opened")).all()

    for name in ("admin", "admin", "admin2"):
        actor(client, actors, name)
        assert client.get(f'/api/v1/admin/reports/{report["id"]}').status_code == 200
    assert len(opened()) == 2
    with sessions() as db:
        for event in db.scalars(select(AuditEvent).where(AuditEvent.event_type == "report.opened")):
            event.created_at -= timedelta(minutes=61)
        db.commit()
    client.get(f'/api/v1/admin/reports/{report["id"]}')
    assert len(opened()) == 3


def test_case_actions(workflow):
    client, actors, sessions, _ = workflow
    _, project, _ = open_project(workflow)
    report = send_report(workflow, "outsider", project_id=project["id"]).json()
    actor(client, actors, "admin")
    assert act(client, report, "release_project").status_code == 409
    path = f'/admin/reports/{report["id"]}/actions'
    assert post(client, path, {"action": "triage", "explanation": "short"}, 1).status_code == 422
    assert post(client, path, {"action": "triage", "explanation": REASON}).status_code == 428

    key = str(uuid4())
    triaged = act(client, report, "triage", key=key)
    assert triaged.status_code == 201, triaged.text
    case = triaged.json()
    assert (case["status"], case["row_version"], triaged.headers["ETag"]) == ("triaged", 2, '"2"')
    assert case["assigned_admin"]["id"] == actors["admin"]["id"]
    assert act(client, report, "triage", key=key).json() == case  # a repeat changes nothing
    assert act(client, report, "investigate").status_code == 412
    assert act(client, case, "triage").status_code == 409

    actor(client, actors, "admin2")
    case = act(client, case, "escalate").json()
    assert case["assigned_admin"]["id"] == actors["admin"]["id"]
    case = act(client, case, "investigate").json()
    held = act(client, case, "hold_project")
    assert held.status_code == 201, held.text
    case = held.json()
    assert (case["status"], case["project_on_hold"]) == ("investigating", True)
    assert act(client, case, "hold_project").status_code == 409
    case = act(client, case, "resolve").json()
    for action in ("triage", "investigate", "escalate", "resolve", "hold_project"):
        assert act(client, case, action).status_code == 409
    released = act(client, case, "release_project").json()
    assert (released["status"], released["project_on_hold"]) == ("resolved", False)
    assert act(client, released, "hold_project").status_code == 409
    assert [a["action"] for a in released["actions"]] == [
        "triage", "escalate", "investigate", "hold_project", "resolve", "release_project"]
    with sessions() as db:
        assert len(db.scalars(select(ReportAction)).all()) == 6
        assert db.get(Project, UUID(project["id"])).row_version == project["row_version"] + 2


def test_a_hold_pauses_the_project_without_saying_why(workflow):
    client, actors, sessions, _ = workflow
    _, project, terms = open_project(workflow, capacity=3)
    application, offer = make_offer(workflow, project, terms)
    waiting, _ = make_offer(workflow, project, terms, "student2")
    report = send_report(workflow, "student1", project_id=project["id"]).json()
    actor(client, actors, "admin")
    case = act(client, report, "hold_project").json()

    def paused(response):
        assert response.status_code == 409, response.text
        assert response.json()["error"]["message"] == PAUSED

    actor(client, actors, "outsider")
    assert client.get("/api/v1/projects").json()["items"] == []
    assert client.get(f'/api/v1/projects/{project["id"]}').status_code == 404
    assert client.get(f'/api/v1/projects/{project["id"]}/terms-versions/{terms["id"]}').status_code == 404
    # The page they had open still carries the old version; they should see the pause, not "refresh".
    paused(post(client, f'/projects/{project["id"]}/applications', application_body(terms["id"]), project["row_version"]))
    actor(client, actors, "student1")
    paused(accept(client, offer, terms))
    actor(client, actors, "owner")
    paused(post(client, f'/applications/{waiting["id"]}/offer', {
        "terms_version_id": terms["id"], "expires_at": (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()}, 2))
    paused(post(client, f'/projects/{project["id"]}/start', {}, project["row_version"]))
    paused(post(client, f'/projects/{project["id"]}/complete', {"explanation": "Synthetic completion reason."}, project["row_version"]))
    seen = client.get(f'/api/v1/projects/{project["id"]}')
    assert seen.json()["on_hold"] is True and seen.json()["status"] == "open"
    assert "report" not in seen.text.lower() and "MARKER" not in seen.text

    actor(client, actors, "student2")
    left = post(client, f'/applications/{waiting["id"]}/withdraw', {}, 2)
    assert left.status_code == 200, left.text

    actor(client, actors, "admin")
    assert act(client, case, "release_project").status_code == 201
    actor(client, actors, "student1")
    part = accept(client, offer, terms)
    assert part.status_code == 201, part.text
    assert len(client.get("/api/v1/projects").json()["items"]) == 1

    actor(client, actors, "admin")
    assert act(client, case, "hold_project", version=case["row_version"] + 1).status_code == 201
    actor(client, actors, "student1")
    withdrew = post(client, f'/participations/{part.json()["id"]}/withdraw', {}, part.json()["row_version"])
    assert withdrew.status_code == 200, withdrew.text


def test_public_project_leaves_out_the_hold():
    from app.projects.router import public_project
    assert "on_hold" not in public_project(Project(title="Synthetic", on_hold=True))


def test_changing_your_own_display_name(workflow):
    client, actors, sessions, _ = workflow
    actor(client, actors, "outsider")
    me = client.get("/api/v1/me").json()

    def rename(body, version=None, key=None):
        headers = {"Idempotency-Key": key or str(uuid4())}
        if version:
            headers["If-Match"] = f'"{version}"'
        return client.patch("/api/v1/me", json=body, headers=headers)

    key = str(uuid4())
    changed = rename({"display_name": "  Synthetic New Name "}, me["row_version"], key)
    assert changed.status_code == 200, changed.text
    assert changed.json()["display_name"] == "Synthetic New Name"
    assert changed.json() == client.get("/api/v1/me").json()
    assert changed.headers["ETag"] == f'"{me["row_version"] + 1}"'
    assert rename({"display_name": "  Synthetic New Name "}, me["row_version"], key).json() == changed.json()
    assert rename({"display_name": "Another Name"}, me["row_version"]).status_code == 412
    assert rename({"display_name": "Another Name"}).status_code == 428
    assert rename({"display_name": " "}, me["row_version"] + 1).status_code == 422
    assert rename({"display_name": "Another Name", "email": "x@example.invalid"}, me["row_version"] + 1).status_code == 422
    client.cookies.clear()
    assert rename({"display_name": "Another Name"}, me["row_version"] + 1).status_code == 401
    with sessions() as db:
        [event] = db.scalars(select(AuditEvent).where(AuditEvent.event_type == "account.display_name_changed")).all()
        assert (event.entity_id, event.details) == (UUID(me["id"]), {})
        assert db.get(User, UUID(me["id"])).display_name == "Synthetic New Name"


def test_audit_log_never_names_the_reporter(workflow):
    client, actors, sessions, _ = workflow
    _, project, terms = open_project(workflow)
    active_participation(workflow, project, terms)
    report = send_report(workflow, "student1", project_id=project["id"]).json()
    actor(client, actors, "admin")
    assert client.get(f'/api/v1/admin/reports/{report["id"]}').status_code == 200

    def events():
        items = client.get("/api/v1/admin/audit-logs?limit=200").json()["items"]
        return {item["event_type"] for item in items if item["entity_id"] == report["id"]}

    # An unconnected administrator sees that the case was opened, but not who raised it.
    assert events() == {"report.opened"}
    assert client.get("/api/v1/admin/audit-logs?event_type=report.created").json()["total"] == 0
    # A connected administrator sees nothing about the case.
    with sessions() as db:
        db.add(OrganizationMembership(organization_id=UUID(project["organization_id"]),
                                      user_id=UUID(actors["admin2"]["id"]), role="reviewer", status="active"))
        db.commit()
    actor(client, actors, "admin2")
    assert events() == set()
