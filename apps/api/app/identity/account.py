"""Changes people make to their own account."""

from fastapi import APIRouter, Request, Response

from app.core.access import Actor, DB, command_response
from app.core.commands import audit, execute, precondition
from app.identity.schemas import AccountUpdate, UserSelf
from app.identity.service import build_user_self_dto

router = APIRouter(tags=["Identity & Authorization"])


@router.patch("/me", response_model=UserSelf)
def update_my_account(body: AccountUpdate, request: Request, response: Response, db: DB, user: Actor):
    def action():
        db.refresh(user)  # execute() has locked the row; read what's there now, not what sign-in loaded
        precondition(request, user)
        user.display_name = body.display_name
        user.row_version += 1
        audit(db, user, request, "account.display_name_changed", user)
        db.flush()
        return build_user_self_dto(user, db=db)
    return command_response(response, execute(db, user, request, body.model_dump(mode="json"), lambda: None, action))
