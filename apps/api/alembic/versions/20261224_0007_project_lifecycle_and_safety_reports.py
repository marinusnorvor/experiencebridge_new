"""Let projects close, cancel or pause, and store safety reports."""
from alembic import op
import sqlalchemy as sa

revision = "20261224_0007"
down_revision = "20261105_0006"
branch_labels = None
depends_on = None

OLD = "status IN ('draft','pending_review','changes_requested','rejected','open','in_progress','completed','cancelled')"
NEW = OLD.replace("'open',", "'open','closed_to_applications',")


def record(table):
    return [sa.Column("id", sa.Uuid(), nullable=False), sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("row_version", sa.Integer(), nullable=False)]


def upgrade():
    with op.batch_alter_table("projects") as table:
        table.drop_constraint(op.f("ck_projects_status"), type_="check")
        table.create_check_constraint(op.f("ck_projects_status"), NEW)
        table.add_column(sa.Column("on_hold", sa.Boolean(), nullable=False, server_default=sa.false()))
        table.add_column(sa.Column("cancellation_reason", sa.Text(), nullable=True))
    op.create_table(
        "reports", *record("reports"),
        sa.Column("reporter_user_id", sa.Uuid(), sa.ForeignKey("users.id", name=op.f("fk_reports_reporter_user_id")), nullable=False),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", name=op.f("fk_reports_project_id"))),
        sa.Column("participation_id", sa.Uuid(), sa.ForeignKey("participations.id", name=op.f("fk_reports_participation_id"))),
        sa.Column("category", sa.String(30), nullable=False),
        sa.Column("severity", sa.String(20), nullable=False),
        sa.Column("details", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("assigned_admin_user_id", sa.Uuid(), sa.ForeignKey("users.id", name=op.f("fk_reports_assigned_admin_user_id"))),
        sa.Column("data_origin", sa.String(20), nullable=False),
        sa.CheckConstraint("category IN ('safety','unfair_work','nonpayment','harassment','confidentiality','fraud','other')", name=op.f("ck_reports_category")),
        sa.CheckConstraint("severity IN ('low','medium','high','urgent')", name=op.f("ck_reports_severity")),
        sa.CheckConstraint("status IN ('open','triaged','investigating','resolved','escalated')", name=op.f("ck_reports_status")),
    )
    op.create_index(op.f("ix_reports_reporter_user_id"), "reports", ["reporter_user_id"])
    op.create_index(op.f("ix_reports_status"), "reports", ["status"])
    op.create_table(
        "report_actions", *record("report_actions"),
        sa.Column("report_id", sa.Uuid(), sa.ForeignKey("reports.id", name=op.f("fk_report_actions_report_id")), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(), sa.ForeignKey("users.id", name=op.f("fk_report_actions_admin_user_id")), nullable=False),
        sa.Column("action", sa.String(30), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.CheckConstraint("action IN ('triage','investigate','escalate','resolve','hold_project','release_project')", name=op.f("ck_report_actions_action")),
    )
    op.create_index(op.f("ix_report_actions_report_id"), "report_actions", ["report_id"])


def downgrade():
    raise RuntimeError("Safety reports require a reviewed, data-preserving rollback plan")
