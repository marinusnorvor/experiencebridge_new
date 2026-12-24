"""Requests and responses for safety reports."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.projects.schemas import Input, RecordRead, ReviewPerson

ReportCategory = Literal["safety", "unfair_work", "nonpayment", "harassment", "confidentiality", "fraud", "other"]
ReportSeverity = Literal["low", "medium", "high", "urgent"]
ReportStatus = Literal["open", "triaged", "investigating", "resolved", "escalated"]
ReportActionName = Literal["triage", "investigate", "escalate", "resolve", "hold_project", "release_project"]


class ReportCreate(Input):
    project_id: UUID | None = None
    participation_id: UUID | None = None
    category: ReportCategory
    severity: ReportSeverity
    details: Annotated[str, Field(min_length=20, max_length=5000)]

    @model_validator(mode="after")
    def one_target(self):
        if (self.project_id is None) == (self.participation_id is None):
            raise ValueError("Report one project or one participation")
        return self


class ReportSummary(RecordRead):
    """What the person who reported can see. Admin notes are never included."""
    project_id: UUID | None
    participation_id: UUID | None
    project_title: str | None = None
    category: ReportCategory
    severity: ReportSeverity
    status: ReportStatus


class ReportSummaryPage(BaseModel):
    items: list[ReportSummary]
    next_cursor: str | None = None


class ReportActionRead(BaseModel):
    action: ReportActionName
    explanation: str
    admin_name: str
    created_at: datetime


class ReportCase(ReportSummary):
    details: str
    reporter: ReviewPerson
    organization_name: str | None = None
    project_on_hold: bool = False
    assigned_admin: ReviewPerson | None = None
    actions: list[ReportActionRead] = []


class ReportCasePage(BaseModel):
    items: list[ReportCase]
    next_cursor: str | None = None


class ReportActionCreate(Input):
    action: ReportActionName
    explanation: Annotated[str, Field(min_length=10, max_length=2000)]
