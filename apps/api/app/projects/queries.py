"""Extra project details that several routes attach to their results."""

from uuid import UUID

from sqlalchemy import select

from app.projects.models import ModerationDecision, Project, TermsVersion


def add_published_terms_ids(db, items, include_submitted=False):
    """Expose the identifier of already-disclosed published terms (and submitted terms for org members)."""
    if not items:
        return
    ids = [UUID(str(item["id"])) for item in items]
    rows = db.execute(select(TermsVersion.project_id, TermsVersion.id).join(
        Project, (Project.id == TermsVersion.project_id) &
        (Project.published_terms_version == TermsVersion.version_no)
    ).where(Project.id.in_(ids))).all()
    terms = {str(project_id): str(version_id) for project_id, version_id in rows}
    for item in items:
        item["published_terms_version_id"] = terms.get(str(item["id"]))
    if include_submitted:
        sub_rows = db.execute(select(TermsVersion.project_id, TermsVersion.id).join(
            Project, (Project.id == TermsVersion.project_id) &
            (Project.submitted_terms_version == TermsVersion.version_no)
        ).where(Project.id.in_(ids))).all()
        sub_terms = {str(project_id): str(version_id) for project_id, version_id in sub_rows}
        for item in items:
            item["submitted_terms_version_id"] = sub_terms.get(str(item["id"]))


def moderation_summaries(db, project_ids):
    """Moderation history per project, newest first: decision, reason and time only (no admin identity)."""
    if not project_ids:
        return {}
    rows = db.scalars(select(ModerationDecision).where(ModerationDecision.project_id.in_(project_ids))
                      .order_by(ModerationDecision.created_at.desc(), ModerationDecision.id)).all()
    result = {}
    for row in rows:
        result.setdefault(str(row.project_id), []).append(
            {"decision": row.decision, "explanation": row.explanation, "decided_at": row.created_at})
    return result


def add_latest_moderation(db, items):
    """Org members see the latest admin decision and its reason on their own projects."""
    history = moderation_summaries(db, [UUID(str(item["id"])) for item in items])
    for item in items:
        decisions = history.get(str(item["id"]))
        item["latest_moderation"] = decisions[0] if decisions else None
