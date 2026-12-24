"""The Passport must only claim what the records show, and only to the student it belongs to."""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from app.applications.models import Application, Offer, Participation
from app.assessments.models import Artifact, MentorReview, OrganizationReview, Submission
from app.core.commands import AuditEvent
from app.identity.models import UserRoleGrant
from app.mentorship.models import MentorAssignment
from app.organizations.models import Organization, OrganizationMembership
from app.projects.models import Project, TermsVersion
from app.tests.auth_workflow_helpers import ORIGIN, activate, register_actor, staging_workflow

NOW = datetime(2026, 11, 3, 12, tzinfo=timezone.utc)
DEMONSTRATION = "This is demonstration data, not a real project."
NOT_ACCEPTED = "The organisation has not accepted this work yet."
NO_MENTOR = "No mentor has assessed this work."


class Records:
    """Inserts workflow rows directly, including corrections and revisions that have no route yet."""

    def __init__(self, sessions, actors):
        self.sessions = sessions
        self.ids = {name: UUID(actor["id"]) for name, actor in actors.items()}
        self.clock = NOW

    def add(self, record):
        self.clock += timedelta(minutes=1)
        record.id = record.id or uuid4()
        record.created_at = self.clock
        with self.sessions() as db:
            db.add(record)
            db.commit()
        return record

    def change(self, record, **values):
        with self.sessions() as db:
            stored = db.get(type(record), record.id)
            for key, value in values.items():
                setattr(stored, key, value)
            db.commit()

    def participation(self, status="active", student="student", milestones=("Working page",)):
        owner = self.ids["owner"]
        org = self.add(Organization(display_name="Synthetic org", description="Synthetic", created_by_user_id=owner,
                                    verification_status="verified"))
        self.add(OrganizationMembership(organization_id=org.id, user_id=owner, role="owner"))
        scope = {"milestones": [{"title": title, "acceptance_criteria": ["Works"]} for title in milestones]}
        project = self.add(Project(organization_id=org.id, project_manager_user_id=owner, org_reviewer_user_id=owner,
                                   title="Agreed title", description="Agreed description", capacity=1,
                                   status="in_progress", scope=scope))
        terms = self.add(TermsVersion(project_id=project.id, version_no=1, content_hash="a" * 64, created_by_user_id=owner,
                                      snapshot={"title": "Agreed title", "description": "Agreed description", "scope": scope}))
        application = self.add(Application(project_id=project.id, student_user_id=self.ids[student],
                                           seen_terms_version_id=terms.id, motivation="Synthetic",
                                           weekly_minutes_available=60, status="offered"))
        offer = self.add(Offer(application_id=application.id, project_id=project.id, student_user_id=self.ids[student],
                               terms_version_id=terms.id, terms_hash="a" * 64, issued_by_user_id=owner,
                               expires_at=NOW, status="accepted"))
        part = self.add(Participation(project_id=project.id, student_user_id=self.ids[student], offer_id=offer.id,
                                      accepted_terms_version_id=terms.id, status=status))
        part.org, part.project = org, project
        part.assignment = self.add(MentorAssignment(
            participation_id=part.id, project_id=project.id, mentor_user_id=self.ids["mentor"], proposer_user_id=owner,
            context="Synthetic", expires_at=NOW, status="accepted"))
        return part

    def submission(self, part, milestone=0, revision=1, status="submitted"):
        sub = self.add(Submission(
            participation_id=part.id, milestone_index=milestone, revision_no=revision, student_user_id=part.student_user_id,
            summary=f"Summary of revision {revision}", contribution_statement=f"My part in revision {revision}",
            status=status, submitted_at=None if status == "draft" else self.clock))
        self.add(Artifact(submission_id=sub.id, creator_user_id=part.student_user_id, kind="external_url",
                          label=f"Link {revision}", url="https://example.com/work"))
        return sub

    def mentor_review(self, part, sub, decision="reviewed", replaces=None):
        return self.add(MentorReview(
            submission_id=sub.id, assignment_id=part.assignment.id, author_user_id=self.ids["mentor"], decision=decision,
            observations=[{"criterion_text": "Works", "score": 4, "observation": "Checked by keyboard."}],
            participant_feedback="Feedback for the student", manager_summary="SECRET summary for the manager",
            supersedes_review_id=replaces.id if replaces else None))

    def organization_review(self, part, sub, decision="accepted", replaces=None):
        return self.add(OrganizationReview(
            submission_id=sub.id, project_id=part.project_id, reviewer_user_id=self.ids["owner"], decision=decision,
            criteria_results=[{"criterion_text": "Works", "met": decision == "accepted", "explanation": "Checked it."}],
            explanation="Decision explanation", supersedes_review_id=replaces.id if replaces else None))

    def accepted(self, status="completed"):
        part = self.participation(status)
        sub = self.submission(part)
        return part, sub, self.mentor_review(part, sub), self.organization_review(part, sub)


@pytest.fixture
def world(staging_workflow):
    sessions, make_app = staging_workflow
    with TestClient(make_app(), base_url=ORIGIN) as client:
        actors = {name: register_actor(client, name) for name in ("owner", "admin", "student", "other", "mentor")}
        records = Records(sessions, actors)
        with sessions() as db:
            db.add(UserRoleGrant(user_id=records.ids["admin"], role="platform_admin", reason="Synthetic administrator"))
            db.commit()
        activate(client, actors["student"])
        yield client, actors, records


def passport(client):
    response = client.get("/api/v1/me/passport")
    assert response.status_code == 200, response.text
    return response.json()


def only_entry(client):
    entries = passport(client)["entries"]
    assert len(entries) == 1
    return entries[0]


def test_accepted_and_finalised_work_is_verified_with_each_claim_kept_apart(world):
    client, actors, records = world
    part, sub, mentor, organization = records.accepted()
    finalised = records.add(AuditEvent(actor_user_id=records.ids["owner"], event_type="participation.finalized",
                                       entity_id=part.id, request_id="synthetic", details={}))
    response = client.get("/api/v1/me/passport")
    assert response.headers["Cache-Control"] == "no-store, private"
    assert response.json()["student_user_id"] == actors["student"]["id"]
    assert response.json()["student_display_name"] == "Synthetic student"

    entry = only_entry(client)
    assert entry["verified"] is True
    assert datetime.fromisoformat(entry["completed_at"]) == finalised.created_at
    assert entry["limits"] == [DEMONSTRATION]
    work = entry["deliverables"][0]
    assert work["submission_id"] == str(sub.id)
    assert work["milestone_title"] == "Working page"
    assert work["provenance"] == ["self_reported", "platform_recorded", "mentor_reviewed", "organization_accepted"]
    assert work["artifacts"] == [{"kind": "external_url", "label": "Link 1", "url": "https://example.com/work"}]
    assert work["mentor_review"]["review_id"] == str(mentor.id)
    assert work["mentor_review"]["mentor_name"] == "Synthetic mentor"
    assert work["mentor_review"]["feedback"] == "Feedback for the student"
    assert work["mentor_review"]["corrected"] is False
    assert work["organization_review"]["review_id"] == str(organization.id)
    assert work["organization_review"]["corrected"] is False

    preview = client.get(f"/api/v1/participations/{part.id}/passport-preview")
    assert preview.status_code == 200, preview.text
    assert preview.headers["Cache-Control"] == "no-store, private"
    assert preview.json() == entry


def test_private_notes_and_emails_never_appear(world):
    client, actors, records = world
    records.accepted()
    text = client.get("/api/v1/me/passport").text
    assert "SECRET" not in text and "manager_summary" not in text
    assert not any(actor["email"] in text for actor in actors.values())


def test_only_the_student_can_read_their_entry(world):
    client, actors, records = world
    part, *_ = records.accepted()
    path = f"/api/v1/participations/{part.id}/passport-preview"
    for name in ("other", "owner", "mentor", "admin"):
        activate(client, actors[name])
        assert client.get(path).status_code == 404, name
        assert passport(client)["entries"] == [], name
    activate(client, actors["student"])
    unknown = client.get(f"/api/v1/participations/{uuid4()}/passport-preview")
    assert unknown.status_code == 404
    client.cookies.clear()
    assert client.get(path).status_code == 401
    assert client.get("/api/v1/me/passport").status_code == 401


def test_acceptance_alone_is_not_verified_until_the_project_is_finalised(world):
    client, _, records = world
    part, *_ = records.accepted("active")
    for status in ("active", "under_review", "withdrawn", "cancelled"):
        records.change(part, status=status)
        entry = only_entry(client)
        assert entry["verified"] is False, status
        assert "organization_accepted" in entry["deliverables"][0]["provenance"]
    records.change(part, status="partially_completed")
    entry = only_entry(client)
    assert entry["verified"] is True
    assert "This project was partly completed." in entry["limits"]


def test_finalised_without_acceptance_is_not_verified(world):
    client, _, records = world
    part = records.participation("partially_completed")
    sub = records.submission(part)
    entry = only_entry(client)
    assert entry["verified"] is False
    assert entry["deliverables"][0]["provenance"] == ["self_reported", "platform_recorded"]
    assert {NOT_ACCEPTED, NO_MENTOR} <= set(entry["limits"])
    records.mentor_review(part, sub)
    entry = only_entry(client)
    assert entry["verified"] is False
    assert entry["deliverables"][0]["provenance"][-1] == "mentor_reviewed"
    assert NO_MENTOR not in entry["limits"] and NOT_ACCEPTED in entry["limits"]


@pytest.mark.parametrize("decision,limit", [
    ("rejected", "The organisation did not accept this work."),
    ("revisions_requested", "The organisation asked for changes to this work."),
])
def test_a_correction_can_take_acceptance_away(world, decision, limit):
    client, _, records = world
    part, sub, _, accepted = records.accepted()
    replacement = records.organization_review(part, sub, decision, replaces=accepted)
    entry = only_entry(client)
    review = entry["deliverables"][0]["organization_review"]
    assert (review["review_id"], review["decision"], review["corrected"]) == (str(replacement.id), decision, True)
    assert "organization_accepted" not in entry["deliverables"][0]["provenance"]
    assert entry["verified"] is False
    assert limit in entry["limits"]


def test_a_correction_stands_even_if_the_replaced_review_has_a_later_time(world):
    client, _, records = world
    part, sub, mentor, rejected = records.accepted()
    records.change(rejected, decision="rejected", created_at=records.clock + timedelta(days=1))
    records.organization_review(part, sub, "accepted", replaces=rejected)
    records.mentor_review(part, sub, "unable_to_assess", replaces=mentor)
    entry = only_entry(client)
    work = entry["deliverables"][0]
    assert entry["verified"] is True
    assert work["provenance"] == ["self_reported", "platform_recorded", "organization_accepted"]
    assert work["mentor_review"]["corrected"] is True
    assert "The mentor could not assess this work." in entry["limits"]


def test_a_chain_of_corrections_ends_at_the_last_one(world):
    client, _, records = world
    part, sub, _, first = records.accepted()
    second = records.organization_review(part, sub, "rejected", replaces=first)
    third = records.organization_review(part, sub, "accepted", replaces=second)
    entry = only_entry(client)
    assert entry["deliverables"][0]["organization_review"]["review_id"] == str(third.id)
    assert entry["verified"] is True


def test_reviews_of_an_older_revision_do_not_count_for_a_newer_one(world):
    client, _, records = world
    part, *_ = records.accepted()
    newer = records.submission(part, revision=2)
    entry = only_entry(client)
    work = entry["deliverables"]
    assert [d["submission_id"] for d in work] == [str(newer.id)]
    assert work[0]["provenance"] == ["self_reported", "platform_recorded"]
    assert work[0]["mentor_review"] is None and work[0]["organization_review"] is None
    assert [a["label"] for a in work[0]["artifacts"]] == ["Link 2"]
    assert entry["verified"] is False
    assert {NOT_ACCEPTED, NO_MENTOR} <= set(entry["limits"])


def test_a_draft_is_never_shown_and_does_not_hide_submitted_work(world):
    client, _, records = world
    part, sub, *_ = records.accepted()
    records.submission(part, revision=2, status="draft")
    entry = only_entry(client)
    assert [d["submission_id"] for d in entry["deliverables"]] == [str(sub.id)]
    assert entry["verified"] is True

    other = records.participation()
    records.submission(other, status="draft")
    entry = client.get(f"/api/v1/participations/{other.id}/passport-preview").json()
    assert entry["deliverables"] == []
    assert "No work has been submitted." in entry["limits"]


def test_mixed_milestones_name_the_work_each_limit_is_about(world):
    client, _, records = world
    part = records.participation("partially_completed", milestones=("Design", "Build", "Launch"))
    design, build = records.submission(part), records.submission(part, milestone=1)
    records.mentor_review(part, design)
    records.organization_review(part, design)
    records.organization_review(part, build, "rejected")
    entry = only_entry(client)
    assert entry["verified"] is True
    assert entry["deliverables"][1]["provenance"] == ["self_reported", "platform_recorded"]
    assert entry["limits"] == [
        "This project was partly completed.",
        "No work was submitted for “Launch”.",
        "The organisation did not accept “Build”.",
        "No mentor has assessed “Build”.",
        DEMONSTRATION,
    ]


@pytest.mark.parametrize("status", ["withdrawn", "cancelled"])
def test_stopped_projects_appear_only_with_submitted_work(world, status):
    client, _, records = world
    part = records.participation(status)
    records.submission(part, status="draft")
    assert passport(client)["entries"] == []
    assert client.get(f"/api/v1/participations/{part.id}/passport-preview").status_code == 404
    records.submission(part, revision=2)
    assert only_entry(client)["verified"] is False


def test_withdrawn_organisation_verification_is_shown_now(world):
    client, _, records = world
    part, *_ = records.accepted()
    records.change(part.org, verification_status="changes_requested")
    entry = only_entry(client)
    assert entry["organization_verified"] is False
    assert "The organisation's identity is not currently verified." in entry["limits"]


def test_title_and_description_come_from_the_accepted_terms(world):
    client, _, records = world
    part, *_ = records.accepted()
    records.change(part.project, title="Grander title", description="Grander description", scope={"milestones": []})
    records.add(TermsVersion(project_id=part.project_id, version_no=2, content_hash="b" * 64,
                             created_by_user_id=records.ids["owner"],
                             snapshot={"title": "Grander title", "description": "Grander", "scope": {"milestones": []}}))
    entry = only_entry(client)
    assert (entry["project_title"], entry["project_description"]) == ("Agreed title", "Agreed description")
    assert entry["deliverables"][0]["milestone_title"] == "Working page"


def test_the_number_of_queries_does_not_grow_with_projects(world):
    client, _, records = world

    def count():
        statements = []

        def record(connection, cursor, statement, *_):
            # The test wraps each request in savepoints, which are not reads.
            if statement.lstrip().upper().startswith(("SELECT", "WITH")):
                statements.append(statement)

        with records.sessions() as db:
            connection = db.connection()
            event.listen(connection, "before_cursor_execute", record)
        try:
            passport(client)
        finally:
            event.remove(connection, "before_cursor_execute", record)
        return len(statements)

    records.accepted()
    one = count()
    assert one > 0
    for _ in range(4):
        records.accepted()
    assert len(passport(client)["entries"]) == 5
    assert count() == one
