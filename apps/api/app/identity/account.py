"""Changes people make to their own account."""

from fastapi import APIRouter, Request, Response

from app.core.access import Actor, DB
from app.core.commands import not_available
from app.identity.schemas import AccountUpdate, UserSelf

router = APIRouter(tags=["Identity & Authorization"])


@router.patch("/me", response_model=UserSelf)
def update_my_account(body: AccountUpdate, request: Request, response: Response, db: DB, user: Actor):
    not_available()
