from fastapi import APIRouter
from sqlalchemy import select

from app.core.deps import DB, CurrentUser
from app.core.errors import AppError
from app.core.rbac import MATRIX, Role
from app.core.security import create_token, verify_password
from app.models import Account, AccountStatus
from app.schemas import AccountOut, LoginIn, MeOut, TokenOut

router = APIRouter(prefix="/auth", tags=["auth"])


def me_out(user: Account) -> MeOut:
    perms = sorted(p.value for p in MATRIX[Role(user.role)])
    return MeOut(**AccountOut.model_validate(user).model_dump(), permissions=perms)


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: DB):
    user = db.scalar(select(Account).where(Account.username == body.username))
    # Unknown user and wrong password look the same; "locked" is only revealed to someone who knows the password.
    if user is None or not verify_password(user.password_hash, body.password):
        raise AppError(401, "INVALID_CREDENTIALS", "Invalid username or password")
    if user.status != AccountStatus.ACTIVE:
        raise AppError(401, "ACCOUNT_LOCKED", "This account is locked")
    return TokenOut(access_token=create_token(user.id, user.role), user=me_out(user))


@router.get("/me", response_model=MeOut)
def me(user: CurrentUser):
    return me_out(user)
