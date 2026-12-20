"""Every route x every role (T29): without the permission -> 403 FORBIDDEN, with it -> never FORBIDDEN.

A new route must be added to ROUTES, otherwise test_every_route_is_listed fails."""

import re

import pytest

from app.core.rbac import MATRIX, Perm
from app.main import app
from tests.conftest import Api

P = Perm
ANY = None  # any signed-in user
PUBLIC = "public"

ROUTES = {
    ("get", "/api/health"): PUBLIC,
    ("post", "/api/auth/login"): PUBLIC,
    ("get", "/api/auth/me"): ANY,
    ("get", "/api/accounts"): P.ACCOUNT_MANAGE,
    ("post", "/api/accounts"): P.ACCOUNT_MANAGE,
    ("put", "/api/accounts/{account_id}"): P.ACCOUNT_MANAGE,
    ("post", "/api/accounts/{account_id}/lock"): P.ACCOUNT_MANAGE,
    ("delete", "/api/accounts/{account_id}"): P.ACCOUNT_MANAGE,
    ("get", "/api/audit"): P.AUDIT_READ,
    ("get", "/api/catalog/departments"): P.CATALOG_READ,
    ("get", "/api/catalog/icd10"): P.CATALOG_READ,
    ("get", "/api/catalog/ingredients"): P.CATALOG_READ,
    ("get", "/api/catalog/drugs"): P.CATALOG_READ,
    ("get", "/api/catalog/services"): P.CATALOG_READ,
    ("get", "/api/catalog/loinc"): P.CATALOG_READ,
    ("get", "/api/patients"): P.PATIENT_READ,
    ("post", "/api/patients"): P.PATIENT_WRITE,
    ("get", "/api/patients/{patient_id}"): P.PATIENT_READ,
    ("put", "/api/patients/{patient_id}"): P.PATIENT_WRITE,
    ("get", "/api/patients/{patient_id}/history"): P.HISTORY_READ,
    ("post", "/api/patients/{patient_id}/history"): P.HISTORY_WRITE,
    ("put", "/api/history/{history_id}"): P.HISTORY_WRITE,
    ("get", "/api/patients/{patient_id}/record"): P.CLINICAL_READ,
    ("get", "/api/patients/{patient_id}/prescriptions"): P.RX_READ,
    ("get", "/api/patients/{patient_id}/statistics"): P.PATIENT_STATS_READ,
    ("get", "/api/encounters"): P.ENCOUNTER_READ,
    ("post", "/api/encounters"): P.ENCOUNTER_WRITE,
    ("get", "/api/encounters/{encounter_id}"): P.ENCOUNTER_READ,
    ("put", "/api/encounters/{encounter_id}"): P.ENCOUNTER_WRITE,
    ("post", "/api/encounters/{encounter_id}/start"): P.ENCOUNTER_START,
    ("get", "/api/encounters/{encounter_id}/vitals"): P.VITALS_READ,
    ("post", "/api/encounters/{encounter_id}/vitals"): P.VITALS_WRITE,
    ("put", "/api/vitals/{vitals_id}"): P.VITALS_WRITE,
    ("get", "/api/encounters/{encounter_id}/examination"): P.CLINICAL_READ,
    ("put", "/api/encounters/{encounter_id}/examination"): P.CLINICAL_WRITE,
    ("get", "/api/encounters/{encounter_id}/diagnoses"): P.DIAGNOSIS_READ,
    ("post", "/api/encounters/{encounter_id}/diagnoses"): P.CLINICAL_WRITE,
    ("put", "/api/diagnoses/{diagnosis_id}"): P.CLINICAL_WRITE,
    ("get", "/api/encounters/{encounter_id}/dispositions"): P.DISPOSITION_READ,
    ("post", "/api/encounters/{encounter_id}/dispositions"): P.DISPOSITION_WRITE,
    ("get", "/api/encounters/{encounter_id}/prescriptions"): P.RX_READ,
    ("post", "/api/encounters/{encounter_id}/prescriptions"): P.RX_WRITE,
    ("put", "/api/prescriptions/{prescription_id}"): P.RX_WRITE,
    ("post", "/api/prescriptions/{prescription_id}/cancel"): P.RX_WRITE,
    ("get", "/api/encounters/{encounter_id}/orders"): P.ORDER_READ,
    ("post", "/api/encounters/{encounter_id}/orders"): P.ORDER_WRITE,
    ("put", "/api/orders/{order_id}"): P.ORDER_WRITE,
    ("post", "/api/orders/{order_id}/cancel"): P.ORDER_WRITE,
    ("get", "/api/orders/{order_id}"): P.ORDER_READ,
    ("get", "/api/orders/{order_id}/result"): P.RESULT_READ,
    ("get", "/api/orders/worklist"): P.ORDER_RECEIVE,
    ("post", "/api/orders/{order_id}/receive"): P.ORDER_RECEIVE,
    ("put", "/api/orders/{order_id}/lab-result"): P.RESULT_WRITE,
    ("put", "/api/orders/{order_id}/imaging-result"): P.RESULT_WRITE,
    ("post", "/api/orders/{order_id}/imaging-result/images"): P.RESULT_WRITE,
    ("delete", "/api/imaging-images/{image_id}"): P.RESULT_WRITE,
    ("get", "/api/imaging-images/{image_id}/file"): P.RESULT_READ,
    ("get", "/api/reports/summary"): P.REPORT_READ,
}


def test_every_route_is_listed():
    served = {(m, path) for path, ops in app.openapi()["paths"].items() for m in ops}
    assert served == set(ROUTES)


def call(api, method, path):
    url = re.sub(r"\{\w+\}", "999999", path).removeprefix("/api")
    kwargs = {"json": {}} if method in ("post", "put") else {}
    return getattr(api, method)(url, **kwargs)


@pytest.mark.parametrize("role", list(MATRIX))
def test_role_against_every_route(role, client, make_user):
    api = Api(client, make_user(role))
    for (method, path), perm in ROUTES.items():
        if perm == PUBLIC:
            continue
        resp = call(api, method, path)
        forbidden = resp.status_code == 403 and resp.json()["error"]["code"] == "FORBIDDEN"
        allowed = perm is ANY or perm in MATRIX[role]
        assert forbidden != allowed, (role, method, path, resp.status_code, resp.text)


def test_no_token_is_rejected_everywhere(client):
    for (method, path), perm in ROUTES.items():
        if perm == PUBLIC:
            continue
        url = re.sub(r"\{\w+\}", "999999", path)
        kwargs = {"json": {}} if method in ("post", "put") else {}
        assert getattr(client, method)(url, **kwargs).status_code == 401, (method, path)
