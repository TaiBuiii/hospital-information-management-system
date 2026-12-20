import jwt
import pytest

from app.core.config import settings
from app.core.rbac import MATRIX, Perm
from tests.conftest import Api, auth, err, ok


def login(client, username, password):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_login_and_me(client, make_user):
    acc = make_user("NURSE", username="nurse_a", password="pass1234")
    token = ok(login(client, "nurse_a", "pass1234"))
    assert token["user"]["role"] == "NURSE"
    assert Perm.VITALS_WRITE in token["user"]["permissions"]
    me = ok(client.get("/api/auth/me", headers={"Authorization": f"Bearer {token['access_token']}"}))
    assert me["id"] == acc.id
    err(login(client, "nurse_a", "wrong"), 401, "INVALID_CREDENTIALS")
    err(login(client, "nobody", "pass1234"), 401, "INVALID_CREDENTIALS")


def test_token_errors(client, make_user):
    err(client.get("/api/auth/me"), 401, "UNAUTHENTICATED")
    err(client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"}), 401, "UNAUTHENTICATED")
    acc = make_user("NURSE")
    expired = jwt.encode({"sub": str(acc.id), "role": acc.role, "exp": 1}, settings.jwt_secret, algorithm="HS256")
    err(client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}), 401, "TOKEN_EXPIRED")


def test_admin_manages_accounts(as_role, client):
    admin = as_role("ADMIN")
    body = {"username": "ktv.lab1", "full_name": "KTV Lab", "role": "PARACLINICAL", "password": "secret123"}
    err(admin.post("/accounts", body), 422)  # paraclinical staff need a type
    acc = ok(admin.post("/accounts", {**body, "paraclinical_type": "LAB"}), 201)
    err(admin.post("/accounts", {**body, "paraclinical_type": "LAB"}), 409, "USERNAME_EXISTS")
    assert ok(login(client, "ktv.lab1", "secret123"))

    locked = ok(admin.post(f"/accounts/{acc['id']}/lock"))
    assert locked["status"] == "LOCKED"
    err(login(client, "ktv.lab1", "secret123"), 401, "ACCOUNT_LOCKED")
    assert ok(admin.post(f"/accounts/{acc['id']}/lock"))["version"] == locked["version"]  # idempotent
    # Locked is a final state: no unlock route and no more updates
    assert admin.post(f"/accounts/{acc['id']}/unlock").status_code in (404, 405)
    err(admin.put(f"/accounts/{acc['id']}", {**body, "paraclinical_type": "LAB", "version": locked["version"]}),
        409, "ACCOUNT_LOCKED_READONLY")

    other = ok(admin.post("/accounts", {**body, "username": "ktv.lab2", "paraclinical_type": "LAB"}), 201)
    upd = ok(admin.put(f"/accounts/{other['id']}", {**body, "username": "ktv.lab2", "paraclinical_type": "IMAGING",
                                                     "password": "newpass99", "version": other["version"]}))
    assert upd["paraclinical_type"] == "IMAGING" and upd["status"] == "ACTIVE"
    err(admin.put(f"/accounts/{other['id']}", {**body, "username": "ktv.lab2", "paraclinical_type": "LAB",
                                                "version": 1}), 409, "STALE_VERSION")
    assert ok(login(client, "ktv.lab2", "newpass99"))

    mine = next(a for a in ok(admin.get("/accounts", params={"size": 200}))["items"]
                if a["id"] == admin.user.id)
    err(admin.put(f"/accounts/{mine['id']}", {"username": mine["username"], "full_name": mine["full_name"],
                                               "role": "NURSE", "version": mine["version"]}),
        409, "CANNOT_DEMOTE_SELF")
    assert ok(admin.get("/accounts", params={"role": "PARACLINICAL"}))["total"] >= 1

    audit = ok(admin.get("/audit", params={"entity": "account", "entity_id": other["id"]}))
    assert audit["total"] >= 2
    assert all("password_hash" not in a["changes"] for a in audit["items"])
    assert any(a["changes"].get("password") == "changed" for a in audit["items"])

    self_locked = ok(admin.post(f"/accounts/{admin.user.id}/lock"))
    assert self_locked["status"] == "LOCKED"
    err(admin.get("/accounts"), 401, "UNAUTHENTICATED")


def test_locked_user_token_rejected(as_role, db):
    nurse = as_role("NURSE")
    nurse.user.status = "LOCKED"
    db.commit()
    err(nurse.get("/auth/me"), 401)


# Representative endpoint per permission: (method, url, permission)
GUARDED = [
    ("get", "/patients", Perm.PATIENT_READ),
    ("post", "/patients", Perm.PATIENT_WRITE),
    ("post", "/encounters", Perm.ENCOUNTER_WRITE),
    ("post", "/encounters/1/start", Perm.ENCOUNTER_START),
    ("post", "/encounters/1/vitals", Perm.VITALS_WRITE),
    ("put", "/encounters/1/examination", Perm.CLINICAL_WRITE),
    ("post", "/encounters/1/prescriptions", Perm.RX_WRITE),
    ("post", "/encounters/1/orders", Perm.ORDER_WRITE),
    ("get", "/orders/worklist", Perm.ORDER_RECEIVE),
    ("put", "/orders/1/lab-result", Perm.RESULT_WRITE),
    ("post", "/encounters/1/dispositions", Perm.DISPOSITION_WRITE),
    ("get", "/accounts", Perm.ACCOUNT_MANAGE),
    ("get", "/audit", Perm.AUDIT_READ),
    ("get", "/reports/summary", Perm.REPORT_READ),
    ("get", "/patients/1/statistics", Perm.PATIENT_STATS_READ),
]


@pytest.mark.parametrize("role", list(MATRIX))
def test_permission_matrix_enforced(role, client, make_user):
    api = Api(client, make_user(role))
    for method, url, perm in GUARDED:
        resp = getattr(api, method)(url, **({"json": {}} if method in ("post", "put") else {}))
        if perm in MATRIX[role]:
            assert resp.status_code != 403 or resp.json()["error"]["code"] != "FORBIDDEN", (role, url)
        else:
            assert resp.status_code == 403, (role, url, resp.text)
            assert resp.json()["error"]["code"] == "FORBIDDEN"


def test_auth_helper_header(make_user):
    assert auth(make_user("ADMIN"))["Authorization"].startswith("Bearer ")


def test_admin_can_delete_only_own_account(as_role, make_user, client):
    admin = as_role("ADMIN")
    other = make_user("NURSE", username="nurse_keep", password="pass1234")
    err(admin.delete(f"/accounts/{other.id}"), 409, "CANNOT_DELETE_OTHERS")
    assert ok(login(client, "nurse_keep", "pass1234"))
    assert admin.delete(f"/accounts/{admin.user.id}").status_code == 204
    err(admin.get("/accounts"), 401, "UNAUTHENTICATED")
