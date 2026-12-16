from typing import Annotated

import jwt
from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.core.db import current_actor_id, get_db
from app.core.errors import AppError, forbidden
from app.core.rbac import Perm, has_perm
from app.core.security import decode_token
from app.models import Account, AccountStatus

DB = Annotated[Session, Depends(get_db)]


def get_current_user(db: DB, authorization: Annotated[str | None, Header()] = None) -> Account:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(401, "UNAUTHENTICATED", "Missing bearer token")
    try:
        payload = decode_token(authorization.split(" ", 1)[1])
    except jwt.ExpiredSignatureError as exc:
        raise AppError(401, "TOKEN_EXPIRED", "Token expired") from exc
    except jwt.PyJWTError as exc:
        raise AppError(401, "UNAUTHENTICATED", "Invalid token") from exc
    user = db.get(Account, int(payload["sub"]))
    if user is None or user.status != AccountStatus.ACTIVE:
        raise AppError(401, "UNAUTHENTICATED", "Account unavailable")
    current_actor_id.set(user.id)
    db.info["actor_id"] = user.id  # read by the audit listener (contextvars do not cross threadpool calls)
    return user


CurrentUser = Annotated[Account, Depends(get_current_user)]


def require(*perms: Perm):
    """Dependency: the current user must hold every permission listed."""

    def _check(user: CurrentUser) -> Account:
        for perm in perms:
            if not has_perm(user.role, perm):
                raise forbidden("FORBIDDEN", f"Missing permission {perm}")
        return user

    return _check
