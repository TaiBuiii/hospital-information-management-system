"""Test harness: a dedicated `<db>_test` database migrated with Alembic, catalogs seeded once,
and every test wrapped in a transaction that is rolled back (endpoints' commits become savepoints)."""

import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.core.config import settings

BASE_URL = make_url(settings.database_url)
TEST_URL = BASE_URL.set(database=f"{BASE_URL.database}_test")
os.environ["DATABASE_URL"] = TEST_URL.render_as_string(hide_password=False)
settings.database_url = os.environ["DATABASE_URL"]
settings.jwt_secret = "test-secret-key-that-is-long-enough-for-hs256"
settings.upload_dir = str(Path(__file__).parent / ".uploads")

from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from alembic import command  # noqa: E402
from app.core.db import get_db, make_engine  # noqa: E402
from app.core.security import create_token, hash_password  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account  # noqa: E402


@pytest.fixture(scope="session")
def engine():
    admin = create_engine(BASE_URL, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{TEST_URL.database}" WITH (FORCE)'))
        conn.execute(text(f'CREATE DATABASE "{TEST_URL.database}"'))
    admin.dispose()

    cfg = Config(str(Path(__file__).parent.parent / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).parent.parent / "alembic"))
    cfg.set_main_option("sqlalchemy.url", os.environ["DATABASE_URL"].replace("%", "%%"))
    command.upgrade(cfg, "head")

    eng = make_engine(TEST_URL)
    from app.seed import seed_catalogs

    with Session(eng) as db:
        seed_catalogs(db)
    yield eng
    eng.dispose()


@pytest.fixture
def db(engine) -> Iterator[Session]:
    conn = engine.connect()
    trans = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", autoflush=False, expire_on_commit=False)
    yield session
    session.close()
    trans.rollback()
    conn.close()


@pytest.fixture
def client(db) -> Iterator[TestClient]:
    def _db():
        try:
            yield db
        finally:
            db.rollback()  # like a closed request session: drop whatever the request did not commit

    app.dependency_overrides[get_db] = _db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


ROLE_DEFAULTS = {
    "ADMIN": {},
    "RECEPTIONIST": {},
    "NURSE": {},
    "DOCTOR": {},
    "PARACLINICAL": {"paraclinical_type": "LAB"},
}


@pytest.fixture
def make_user(db) -> Callable[..., Account]:
    counter = iter(range(1, 10_000))

    def _make(role: str = "DOCTOR", **kw) -> Account:
        data = {**ROLE_DEFAULTS[role], **kw}
        acc = Account(
            username=data.pop("username", f"{role.lower()}{next(counter)}"),
            password_hash=hash_password(data.pop("password", "secret123")),
            full_name=data.pop("full_name", f"Test {role}"),
            role=role,
            **data,
        )
        db.add(acc)
        db.commit()  # releases the savepoint; the outer test transaction is still rolled back at the end
        return acc

    return _make


def auth(acc: Account) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_token(acc.id, acc.role)}"}


@pytest.fixture
def as_role(client, make_user) -> Callable[..., "Api"]:
    """as_role("DOCTOR") -> an Api bound to a fresh account of that role."""

    def _as(role: str, **kw) -> Api:
        return Api(client, make_user(role, **kw))

    return _as


class Api:
    def __init__(self, client: TestClient, user: Account):
        self.client, self.user, self.headers = client, user, auth(user)

    def get(self, url, **kw):
        return self.client.get("/api" + url, headers=self.headers, **kw)

    def post(self, url, json=None, **kw):
        return self.client.post("/api" + url, json=json, headers=self.headers, **kw)

    def put(self, url, json=None, **kw):
        return self.client.put("/api" + url, json=json, headers=self.headers, **kw)

    def delete(self, url, **kw):
        return self.client.delete("/api" + url, headers=self.headers, **kw)


def ok(resp, status: int = 200):
    assert resp.status_code == status, resp.text
    return resp.json()


def err(resp, status: int, code: str | None = None):
    assert resp.status_code == status, resp.text
    body = resp.json()
    if code:
        assert body["error"]["code"] == code, body
    return body
