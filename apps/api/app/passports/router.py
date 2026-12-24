"""Private Passport routes. Only the student can read them."""

from uuid import UUID

from fastapi import APIRouter, Depends, Response

from app.core.access import Actor, DB, demonstration_environment
from app.core.commands import not_available
from app.passports.schemas import PassportEntry, PassportRead

router = APIRouter(tags=["Experience Passport"], dependencies=[Depends(demonstration_environment)])


@router.get("/me/passport", response_model=PassportRead)
def my_passport(response: Response, db: DB, user: Actor):
    not_available()


@router.get("/participations/{participation_id}/passport-preview", response_model=PassportEntry)
def passport_preview(participation_id: UUID, response: Response, db: DB, user: Actor):
    not_available()
