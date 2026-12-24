"""Private Passport routes. Only the student can read them."""

from uuid import UUID

from fastapi import APIRouter, Depends, Response

from app.core.access import Actor, DB, demonstration_environment
from app.core.commands import fail
from app.passports.schemas import PassportEntry, PassportRead
from app.passports.service import build_entries

router = APIRouter(tags=["Experience Passport"], dependencies=[Depends(demonstration_environment)])


@router.get("/me/passport", response_model=PassportRead)
def my_passport(response: Response, db: DB, user: Actor):
    response.headers["Cache-Control"] = "no-store, private"
    return {"student_user_id": user.id, "student_display_name": user.display_name, "entries": build_entries(db, user)}


@router.get("/participations/{participation_id}/passport-preview", response_model=PassportEntry)
def passport_preview(participation_id: UUID, response: Response, db: DB, user: Actor):
    # The same answer for "not yours" and "doesn't exist", so nobody can probe for other people's records.
    entries = build_entries(db, user, participation_id)
    if not entries:
        fail("NOT_FOUND", "There is no Passport entry for this project.", 404)
    response.headers["Cache-Control"] = "no-store, private"
    return entries[0]
