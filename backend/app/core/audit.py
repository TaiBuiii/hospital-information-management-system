"""Writes one audit_log row per insert/update/delete of any model marked `Audited`."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import event, insert, inspect
from sqlalchemy.orm import Session, object_session

from app.core.config import settings
from app.core.db import Audited, current_actor_id
from app.models import AuditLog

_SKIP = {"created_at", "updated_at", "version", "password_hash", "content"}


def _jsonable(value):
    if isinstance(value, datetime) and value.tzinfo:
        value = value.astimezone(ZoneInfo(settings.timezone))
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, int | float | str | bool) or value is None:
        return value
    return str(value)


def _changes(obj, action: str) -> dict:
    state = inspect(obj)
    out: dict = {}
    for attr in state.mapper.column_attrs:
        key = attr.key
        if key in _SKIP:
            continue
        hist = state.attrs[key].history
        if action == "UPDATE":
            if hist.has_changes():
                old = hist.deleted[0] if hist.deleted else None
                new = hist.added[0] if hist.added else None
                out[key] = [_jsonable(old), _jsonable(new)]
        else:
            out[key] = _jsonable(state.attrs[key].value if action == "INSERT" else (hist.unchanged or [None])[0])
    if "password_hash" in {a.key for a in state.mapper.column_attrs}:
        if action == "UPDATE" and state.attrs["password_hash"].history.has_changes():
            out["password"] = "changed"
    return out


def _row(session: Session, obj, action: str, changes: dict) -> dict:
    identity = inspect(obj).identity
    return {
        "entity": obj.__tablename__,
        "entity_id": str(identity[0] if identity else getattr(obj, "id", "")),
        "action": action,
        "actor_id": session.info.get("actor_id", current_actor_id.get()),
        "changes": changes,
    }


def record_update(session: Session, obj, changes: dict[str, tuple]) -> None:
    """For changes the database made on its own (triggers), which the ORM listeners cannot see."""
    diff = {key: [_jsonable(old), _jsonable(new)] for key, (old, new) in changes.items()}
    session.connection().execute(insert(AuditLog.__table__), [_row(session, obj, "UPDATE", diff)])


@event.listens_for(Session, "after_flush")
def _write_audit(session: Session, _ctx) -> None:
    rows = []
    for action, objs in (("INSERT", session.new), ("UPDATE", session.dirty)):
        for obj in objs:
            if not isinstance(obj, Audited):
                continue
            if action == "UPDATE" and not session.is_modified(obj, include_collections=False):
                continue
            changes = _changes(obj, action)
            if action == "UPDATE" and not changes:
                continue
            rows.append(_row(session, obj, action, changes))
    if rows:
        session.connection().execute(insert(AuditLog.__table__), rows)


# A mapper event, not session.deleted: that set misses rows removed as orphans of a replaced collection.
@event.listens_for(Audited, "after_delete", propagate=True)
def _write_delete_audit(_mapper, connection, obj) -> None:
    connection.execute(insert(AuditLog.__table__), [_row(object_session(obj), obj, "DELETE", _changes(obj, "DELETE"))])
