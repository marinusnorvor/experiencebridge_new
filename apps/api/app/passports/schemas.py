"""The Experience Passport, built by the server from recorded facts.

Three claims stay separate: what the student says, what the mentor assessed, and what the organisation accepted.
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.assessments.schemas import MentorObservation, OrganizationCriterionResult

Provenance = Literal["self_reported", "platform_recorded", "mentor_reviewed", "organization_accepted"]


class PassportArtifact(BaseModel):
    kind: Literal["external_url", "text_excerpt"]
    label: str
    url: str | None = None


class PassportMentorReview(BaseModel):
    review_id: UUID
    mentor_name: str
    decision: Literal["reviewed", "revision_requested", "unable_to_assess"]
    observations: list[MentorObservation]
    feedback: str | None = None
    reviewed_at: datetime
    corrected: bool = False


class PassportOrganizationReview(BaseModel):
    review_id: UUID
    reviewer_name: str
    decision: Literal["accepted", "revisions_requested", "rejected"]
    criteria_results: list[OrganizationCriterionResult]
    explanation: str
    reviewed_at: datetime
    corrected: bool = False


class PassportDeliverable(BaseModel):
    """The latest submitted revision for one milestone."""
    submission_id: UUID
    milestone_index: int
    milestone_title: str
    revision_no: int
    submitted_at: datetime
    summary: str
    contribution_statement: str
    provenance: list[Provenance]
    artifacts: list[PassportArtifact]
    mentor_review: PassportMentorReview | None = None
    organization_review: PassportOrganizationReview | None = None


class PassportEntry(BaseModel):
    participation_id: UUID
    project_id: UUID
    project_title: str
    project_description: str
    organization_name: str
    organization_verified: bool
    participation_status: str
    started_at: datetime
    completed_at: datetime | None = None
    # True only when the organisation accepted work and the participation was finalised.
    verified: bool
    deliverables: list[PassportDeliverable]
    # Plain sentences on what this entry does not prove.
    limits: list[str]
    data_origin: Literal["synthetic"]


class PassportRead(BaseModel):
    student_user_id: UUID
    student_display_name: str
    entries: list[PassportEntry]
