"""Safety reports and the administrator actions taken on them. Reports never appear in a Passport."""

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.organizations.models import Record


class Report(Record, Base):
    __tablename__ = "reports"
    __table_args__ = (
        CheckConstraint("category IN ('safety','unfair_work','nonpayment','harassment','confidentiality','fraud','other')", name="category"),
        CheckConstraint("severity IN ('low','medium','high','urgent')", name="severity"),
        CheckConstraint("status IN ('open','triaged','investigating','resolved','escalated')", name="status"),
    )
    reporter_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"))
    participation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("participations.id"))
    category: Mapped[str] = mapped_column(String(30))
    severity: Mapped[str] = mapped_column(String(20))
    details: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    assigned_admin_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    data_origin: Mapped[str] = mapped_column(String(20), default="synthetic")


class ReportAction(Record, Base):
    __tablename__ = "report_actions"
    __table_args__ = (
        CheckConstraint("action IN ('triage','investigate','escalate','resolve','hold_project','release_project')", name="action"),
    )
    report_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("reports.id"), index=True)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(30))
    explanation: Mapped[str] = mapped_column(Text)
