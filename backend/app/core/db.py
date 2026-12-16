from collections.abc import Iterator
from contextvars import ContextVar
from datetime import datetime

from sqlalchemy import DateTime, Integer, create_engine, event, func
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, declared_attr, mapped_column, sessionmaker

from app.core.config import settings


def make_engine(url):
    engine = create_engine(url, pool_pre_ping=True)

    @event.listens_for(engine, "connect")
    def _session_time_zone(dbapi_connection, _record):
        # Makes date(timestamptz) in queries follow the hospital's calendar. Sent as a statement, not as a
        # startup option, because connection poolers drop or reject startup options.
        with dbapi_connection.cursor() as cursor:
            cursor.execute("select set_config('TimeZone', %s, false)", (settings.timezone,))
        dbapi_connection.commit()

    return engine


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

# Id of the account performing the current request; read by the audit listener.
current_actor_id: ContextVar[int | None] = ContextVar("current_actor_id", default=None)


class Base(DeclarativeBase):
    pass


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class VersionMixin:
    """Optimistic lock: clients send back the version they read; see core.crud.check_version."""

    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")

    @declared_attr.directive
    def __mapper_args__(cls) -> dict:
        # Every UPDATE carries `WHERE version = <value read>`, so two concurrent writers cannot both win.
        # The application bumps the number itself (check_version, transition).
        return {"version_id_col": cls.__table__.c.version, "version_id_generator": False}


class Audited:
    """Marker: every insert/update/delete of this model is written to audit_log."""


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
