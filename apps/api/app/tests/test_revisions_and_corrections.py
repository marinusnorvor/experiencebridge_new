"""New versions of submitted work, and corrections that replace a review without rewriting it."""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select

from app.applications.models import Participation
from app.assessments.models import MentorReview, Submission
from app.core.commands import AuditEvent
from app.tests.auth_workflow_helpers import staging_workflow  # noqa: F401
from app.tests.test_supervisor_mentorship_assessments import setup_active_participation, setup_approved_mentor, workflow  # noqa: F401
from app.tests.test_supervisor_projects import actor, post

WORK = {"milestone_index": 0, "summary": "Built the accessible information page.",
        "contribution_statement": "I wrote the page structure and keyboard support."}
FEEDBACK = "Keyboard focus is clear and the structure is sound."


def mentor_body(decision="reviewed", **extra):
    return {"decision": decision, "participant_feedback": FEEDBACK, **extra}


def org_body(decision="accepted", **extra):
    return {"decision": decision, "explanation": "Checked against the agreed criteria.", **extra}


class Journey:
    """A started project with an accepted mentor."""

    def __init__(self, workflow):
        self.workflow = workflow
        self.client, self.actors, self.sessions, _ = workflow
        _, project, _, part = setup_active_participation(workflow)
        setup_approved_mentor(workflow)
        self.project, self.part_id = project, part["id"]
        self.as_("owner")
        assignment = post(self.client, f"/participations/{self.part_id}/mentor-assignments", {
            "mentor_user_id": self.actors["mentor"]["id"], "context": "Synthetic milestone mentoring.",
            "expires_at": (datetime.now(timezone.utc) + timedelta(days=5)).isoformat()}, part["row_version"]).json()
        self.as_("mentor")
        post(self.client, f'/mentor-assignments/{assignment["id"]}/accept',
             {"conflict_declared": False, "confidentiality_acknowledged": True}, assignment["row_version"])
        self.as_("owner")
        assert post(self.client, f'/projects/{project["id"]}/start', {}, project["row_version"]).status_code == 200

    def as_(self, name):
        actor(self.client, self.actors, name)

    def get(self, path):
        return self.client.get("/api/v1" + path).json()

    def participation(self):
        return self.get(f"/participations/{self.part_id}")

    def draft(self):
        self.as_("student")
        return post(self.client, f"/participations/{self.part_id}/submissions", WORK, self.participation()["row_version"])

    def send(self, draft):
        self.as_("student")
        post(self.client, f'/submissions/{draft["id"]}/external-artifacts',
             {"kind": "external_url", "label": "Preview", "url": "https://example.com/preview"})
        return post(self.client, f'/submissions/{draft["id"]}/submit', {}, self.sub(draft)["row_version"])

    def submitted(self):
        created = self.draft()
        assert created.status_code == 201, created.text
        sent = self.send(created.json())
        assert sent.status_code == 200, sent.text
        return sent.json()

    def sub(self, sub):
        return self.get(f'/submissions/{sub["id"]}')

    def review(self, who, sub, body, key=None):
        self.as_(who)
        kind = "mentor" if who == "mentor" else "organization"
        return post(self.client, f'/submissions/{sub["id"]}/{kind}-reviews', body, self.sub(sub)["row_version"], key)

    def correct(self, who, review, body, version=None, key=None):
        self.as_(who)
        kind = "organization" if "reviewer_user_id" in review else "mentor"
        return post(self.client, f'/{kind}-reviews/{review["id"]}/corrections',
                    {**body, "correction_reason": "I misread the evidence the first time."},
                    review["row_version"] if version is None else version, key)

    def reviews(self, sub, kind="mentor"):
        return self.get(f'/submissions/{sub["id"]}/{kind}-reviews')["items"]


def code(response):
    return response.status_code, response.json()["error"]["code"]


def test_new_revision_keeps_the_earlier_one_and_only_the_latest_can_be_reviewed(workflow):
    journey = Journey(workflow)
    first = journey.submitted()
    asked = journey.review("mentor", first, mentor_body("revision_requested")).json()
    first = journey.sub(first)

    second = journey.submitted()
    assert (second["revision_no"], second["supersedes_submission_id"]) == (2, first["id"])
    assert journey.sub(first) == first
    assert journey.reviews(first) == [asked]

    late = journey.review("mentor", first, mentor_body())
    assert code(late) == (409, "OUTDATED_REVISION") and "version 2" in late.json()["error"]["message"]
    assert code(journey.review("owner", first, org_body("rejected"))) == (409, "OUTDATED_REVISION")
    # Fixing a mistake on an earlier version is allowed, but leaves that version's status alone.
    assert journey.correct("mentor", asked, mentor_body()).status_code == 201
    assert journey.sub(first)["status"] == "revision_requested"


def test_accepted_work_cannot_be_revised_including_a_draft_started_earlier(workflow):
    journey = Journey(workflow)
    first = journey.submitted()
    assert journey.review("mentor", first, mentor_body()).status_code == 201
    waiting = journey.draft()  # still allowed: nothing is accepted yet
    assert waiting.status_code == 201
    assert journey.review("owner", first, org_body()).status_code == 201

    refused = journey.send(waiting.json())
    assert code(refused) == (409, "INVALID_STATE") and "accepted version 1" in refused.json()["error"]["message"]
    assert "accepted version 1" in journey.draft().json()["error"]["message"]

    # The unsendable draft must not block completion.
    journey.as_("student")
    ready = post(journey.client, f"/participations/{journey.part_id}/mark-ready-for-review",
                 {"requested_outcome": "completed", "explanation": "Milestone accepted."}, journey.participation()["row_version"])
    assert ready.status_code == 200, ready.text


def test_acceptance_needs_a_current_reviewed_assessment_and_the_mentor_can_correct_it(workflow):
    journey = Journey(workflow)
    sub = journey.submitted()
    unable = journey.review("mentor", sub, mentor_body("unable_to_assess")).json()
    assert code(journey.review("owner", sub, org_body())) == (409, "INVALID_STATE")
    again = journey.review("mentor", sub, mentor_body())
    assert "Correct your review" in again.json()["error"]["message"]

    assert code(journey.correct("mentor", unable, mentor_body(), version=99)) == (412, "STALE_VERSION")
    for name, status in (("outsider", 404), ("student", 403), ("owner", 403)):
        assert journey.correct(name, unable, mentor_body()).status_code == status, name

    key = "synthetic-correction-key"
    fixed = journey.correct("mentor", unable, mentor_body("revision_requested"), key=key)
    assert fixed.status_code == 201, fixed.text
    replay = journey.correct("mentor", unable, mentor_body("revision_requested"), key=key)
    assert replay.json() == fixed.json()
    fixed = fixed.json()
    assert fixed["supersedes_review_id"] == unable["id"] and fixed["is_current"]
    assert fixed["assignment_id"] == unable["assignment_id"]
    assert journey.sub(sub)["status"] == "revision_requested"
    assert journey.reviews(sub) == [fixed, {**unable, "is_current": False}]
    assert code(journey.correct("mentor", unable, mentor_body())) == (409, "REVIEW_REPLACED")

    assert journey.correct("mentor", fixed, mentor_body()).status_code == 201
    assert journey.sub(sub)["status"] == "submitted"
    assert journey.review("owner", sub, org_body()).status_code == 201

    journey.as_("owner")
    seen_by_org = journey.reviews(sub)
    assert [r["participant_feedback"] for r in seen_by_org] == [None] * 3
    assert [r["correction_reason"] for r in seen_by_org] == [None] * 3
    with journey.sessions() as db:
        assert len(db.scalars(select(MentorReview).where(MentorReview.submission_id == UUID(sub["id"]))).all()) == 3
        assert len(db.scalars(select(AuditEvent).where(AuditEvent.event_type == "mentor_review.corrected")).all()) == 2


def test_organisation_correction_and_finalisation_follow_current_reviews(workflow):
    journey = Journey(workflow)
    sub = journey.submitted()
    mentor = journey.review("mentor", sub, mentor_body()).json()
    accepted = journey.review("owner", sub, org_body()).json()

    assert code(journey.correct("owner", accepted, org_body("rejected"), version=99)) == (412, "STALE_VERSION")
    assert journey.correct("outsider", accepted, org_body("rejected")).status_code == 404
    assert journey.correct("mentor", accepted, org_body("rejected")).status_code == 403
    changed = journey.correct("owner", accepted, org_body("revisions_requested"))
    assert changed.status_code == 201, changed.text
    changed = changed.json()
    assert journey.sub(sub)["status"] == "revision_requested"
    assert journey.reviews(sub, "organization") == [changed, {**accepted, "is_current": False}]
    restored = journey.correct("owner", changed, org_body()).json()
    assert journey.sub(sub)["status"] == "submitted"

    journey.as_("student")
    ready = post(journey.client, f"/participations/{journey.part_id}/mark-ready-for-review",
                 {"requested_outcome": "completed", "explanation": "Milestone accepted."}, journey.participation()["row_version"]).json()
    # A correction made while waiting takes the earlier "reviewed" out of play.
    assert journey.correct("mentor", mentor, mentor_body("unable_to_assess")).status_code == 201
    journey.as_("owner")
    finalise = {"outcome": "completed", "explanation": "Recorded by the manager."}
    blocked = post(journey.client, f"/participations/{journey.part_id}/finalize", finalise, ready["row_version"])
    assert code(blocked) == (409, "COMPLETION_BLOCKED")
    current = journey.reviews(sub)[0]
    assert journey.correct("mentor", current, mentor_body()).status_code == 201
    journey.as_("owner")
    done = post(journey.client, f"/participations/{journey.part_id}/finalize", finalise, ready["row_version"])
    assert done.status_code == 200, done.text

    for who, review, body in (("owner", restored, org_body("rejected")), ("mentor", journey.reviews(sub)[0], mentor_body())):
        ended = journey.correct(who, review, body)
        assert code(ended) == (409, "INVALID_STATE") and "has ended" in ended.json()["error"]["message"]
    with journey.sessions() as db:
        assert db.get(Participation, UUID(journey.part_id)).status == "completed"
        assert db.get(Submission, UUID(sub["id"])).status == "submitted"


def test_work_cannot_be_reviewed_after_the_project_is_cancelled(workflow):
    journey = Journey(workflow)
    sub = journey.submitted()
    journey.as_("owner")
    project = journey.get(f'/projects/{journey.project["id"]}')
    cancelled = post(journey.client, f'/projects/{project["id"]}/cancel',
                     {"explanation": "The programme funding for this work has ended."}, project["row_version"])
    assert cancelled.status_code == 200, cancelled.text
    assert code(journey.review("owner", sub, org_body())) == (409, "INVALID_STATE")
    # Cancelling ends the mentor's assignment, so they lose access altogether.
    journey.as_("mentor")
    assert post(journey.client, f'/submissions/{sub["id"]}/mentor-reviews', mentor_body(), sub["row_version"]).status_code in (403, 404)
