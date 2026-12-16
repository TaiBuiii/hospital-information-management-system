
from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    size: int


def paginate(db: Session, stmt: Select, page: int, size: int) -> tuple[list, int]:
    size = max(1, min(size, 200))
    page = max(1, page)
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = db.scalars(stmt.limit(size).offset((page - 1) * size)).unique().all()
    return list(rows), total


def get_or_404(db: Session, model, ident, name: str | None = None):
    obj = db.get(model, ident)
    if obj is None:
        raise not_found(name or model.__name__)
    return obj


def check_version(obj, version: int | None) -> None:
    """Optimistic lock: reject an update made from a stale read, then bump the version."""
    if version is not None and version != obj.version:
        raise AppError(409, "STALE_VERSION", "The record was changed by someone else; reload it")
    obj.version = obj.version + 1


def apply(obj, data: dict) -> None:
    for key, value in data.items():
        setattr(obj, key, value)
