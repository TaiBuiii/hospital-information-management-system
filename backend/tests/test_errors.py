"""T04: what the database refuses reaches the client in the common error shape."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core import errors


def test_database_constraints_become_error_codes(db):
    app = FastAPI()
    errors.install(app)
    insert = "insert into department (code, name) values (:code, :name)"

    @app.get("/duplicate")
    def duplicate():
        db.execute(text(insert), {"code": "NOI", "name": "trùng mã"})

    @app.get("/invalid")
    def invalid():
        db.execute(text(insert), {"code": "MOI", "name": None})

    client = TestClient(app)
    for path, code in (("/duplicate", "DUPLICATE"), ("/invalid", "CONFLICT")):
        response = client.get(path)
        db.rollback()
        assert response.status_code == 409
        assert response.json()["error"]["code"] == code
