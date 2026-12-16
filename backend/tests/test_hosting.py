"""What a hosted deployment relies on: managed Postgres, no persistent disk, one container for web and API."""

import io

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import Settings, settings
from app.core.web import serve_frontend
from tests.conftest import ok
from tests.helpers import ready_for_doctor


@pytest.mark.parametrize("given", ["postgres://u:p@host:5432/db", "postgresql://u:p@host:5432/db"])
def test_database_url_as_hosting_providers_hand_it_out(given):
    assert Settings(database_url=given).database_url == "postgresql+psycopg://u:p@host:5432/db"


def test_every_table_has_row_level_security(db):
    """Supabase serves the public schema over its own API; without RLS the anon key could read patients."""
    unprotected = db.execute(
        text("select tablename from pg_tables where schemaname='public' and not rowsecurity")
    ).scalars().all()
    assert unprotected == []


def test_uploads_can_live_in_the_database(as_role, db, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "file_storage", "db")
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path))
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    imaging = as_role("PARACLINICAL", paraclinical_type="IMAGING")
    enc = ready_for_doctor(reception, nurse, doctor)
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["HA001"]}), 201)

    content = b"\x89PNG-content"
    url = f"/orders/{order['id']}/imaging-result/images"
    image = ok(imaging.post(url, files={"file": ("phổi.png", io.BytesIO(content), "image/png")}), 201)
    assert not list(tmp_path.rglob("*.*")), "nothing is written to disk"
    fetched = imaging.get(f"/imaging-images/{image['id']}/file")
    assert fetched.status_code == 200 and fetched.content == content
    assert fetched.headers["content-type"] == "image/png"
    assert "ph%E1%BB%95i.png" in fetched.headers["content-disposition"]
    logged = db.execute(text("select changes from audit_log where entity='imaging_result_image'")).scalar_one()
    assert "content" not in logged


def test_health_names_the_running_commit(client, monkeypatch):
    monkeypatch.setattr(settings, "render_git_commit", "abc123")
    assert ok(client.get("/api/health"))["commit"] == "abc123"


def test_one_server_for_pages_and_api(tmp_path):
    (tmp_path / "index.html").write_text("<title>app</title>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "main.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path.parent / "secret.txt").write_text("outside", encoding="utf-8")
    app = FastAPI()

    @app.get("/api/ping")
    def ping():
        return {"ok": True}

    serve_frontend(app, str(tmp_path))
    client = TestClient(app)
    for page in ["/", "/queue", "/encounters/5"]:
        assert "<title>app</title>" in client.get(page).text
    assert client.get("/assets/main.js").text == "console.log(1)"
    assert client.get("/api/ping").json() == {"ok": True}
    assert client.get("/api/unknown").status_code == 404
    assert client.get("/assets/missing.js").status_code == 404
    assert "outside" not in client.get("/..%2fsecret.txt").text
