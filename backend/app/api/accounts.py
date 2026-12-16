"""UC47–UC50 account management and the audit trail (admin only)."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import or_, select

from app.core.crud import Page, check_version, get_or_404, paginate
from app.core.deps import DB, require
from app.core.errors import conflict
from app.core.rbac import Perm, Role
from app.core.security import hash_password
from app.models import Account, AccountStatus, AuditLog, Department
from app.schemas import AccountCreate, AccountOut, AccountUpdate, AuditOut

router = APIRouter(prefix="/accounts", tags=["accounts"])
Admin = Annotated[Account, Depends(require(Perm.ACCOUNT_MANAGE))]


def _ensure_unique(db, username: str, exclude_id: int | None = None) -> None:
    stmt = select(Account.id).where(Account.username == username)
    if exclude_id:
        stmt = stmt.where(Account.id != exclude_id)
    if db.scalar(stmt):
        raise conflict("USERNAME_EXISTS", "Username already exists")


@router.get("", response_model=Page[AccountOut])
def list_accounts(
    db: DB, _: Admin, q: str | None = None, role: Role | None = None, status: AccountStatus | None = None,
    page: int = 1, size: int = 20,
):
    stmt = select(Account).order_by(Account.id)
    if q:
        stmt = stmt.where(or_(Account.username.ilike(f"%{q}%"), Account.full_name.ilike(f"%{q}%")))
    if role:
        stmt = stmt.where(Account.role == role)
    if status:
        stmt = stmt.where(Account.status == status)
    items, total = paginate(db, stmt, page, size)
    return Page(items=items, total=total, page=page, size=size)


@router.post("", response_model=AccountOut, status_code=201)
def create_account(body: AccountCreate, db: DB, _: Admin):
    _ensure_unique(db, body.username)
    if body.department_id:
        get_or_404(db, Department, body.department_id)
    acc = Account(
        username=body.username, full_name=body.full_name, role=body.role,
        paraclinical_type=body.paraclinical_type, department_id=body.department_id,
        password_hash=hash_password(body.password), status=AccountStatus.ACTIVE,
    )
    db.add(acc)
    db.commit()
    return acc


@router.put("/{account_id}", response_model=AccountOut)
def update_account(account_id: int, body: AccountUpdate, db: DB, admin: Admin):
    acc = get_or_404(db, Account, account_id, "Account")
    check_version(acc, body.version)
    _ensure_unique(db, body.username, exclude_id=acc.id)
    if acc.id == admin.id and (body.role != Role.ADMIN or body.status == AccountStatus.LOCKED):
        raise conflict("CANNOT_DEMOTE_SELF", "You cannot lock or change the role of your own account")
    if body.department_id:
        get_or_404(db, Department, body.department_id)
    acc.username, acc.full_name, acc.role = body.username, body.full_name, body.role
    acc.paraclinical_type, acc.department_id = body.paraclinical_type, body.department_id
    if body.status:
        acc.status = body.status
    if body.password:
        acc.password_hash = hash_password(body.password)
    db.commit()
    db.refresh(acc)
    return acc


def _set_status(db, acc_id: int, admin: Account, status: AccountStatus) -> Account:
    acc = get_or_404(db, Account, acc_id, "Account")
    if acc.id == admin.id:
        raise conflict("CANNOT_LOCK_SELF", "You cannot lock your own account")
    acc.status = status
    acc.version += 1
    db.commit()
    db.refresh(acc)
    return acc


@router.post("/{account_id}/lock", response_model=AccountOut)
def lock_account(account_id: int, db: DB, admin: Admin):
    return _set_status(db, account_id, admin, AccountStatus.LOCKED)


@router.post("/{account_id}/unlock", response_model=AccountOut)
def unlock_account(account_id: int, db: DB, admin: Admin):
    return _set_status(db, account_id, admin, AccountStatus.ACTIVE)


audit_router = APIRouter(prefix="/audit", tags=["audit"])


@audit_router.get("", response_model=Page[AuditOut])
def list_audit(
    db: DB, _: Annotated[Account, Depends(require(Perm.AUDIT_READ))],
    entity: str | None = None, entity_id: str | None = None, actor_id: int | None = None,
    page: int = 1, size: int = 50,
):
    stmt = select(AuditLog).order_by(AuditLog.id.desc())
    if entity:
        stmt = stmt.where(AuditLog.entity == entity)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    items, total = paginate(db, stmt, page, size)
    ids = {row.actor_id for row in items if row.actor_id}
    actors = {a.id: a for a in db.scalars(select(Account).where(Account.id.in_(ids)))}
    out = []
    for row in items:
        entry = AuditOut.model_validate(row)
        if actor := actors.get(row.actor_id):
            entry.actor_name, entry.actor_username = actor.full_name, actor.username
        out.append(entry)
    return Page(items=out, total=total, page=page, size=size)
