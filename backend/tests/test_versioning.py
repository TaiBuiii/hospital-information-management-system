"""T30: every update endpoint refuses a write made from a stale read."""

import io

import pytest

from app.main import app
from tests.conftest import err, ok
from tests.helpers import VITALS, final_dx, new_patient, ready_for_doctor

PATIENT_KEYS = ("cccd", "surname", "forename", "dob", "gender")


@pytest.fixture
def world(as_role):
    """One record of everything that can be updated."""
    staff = {role: as_role(role) for role in ("ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR")}
    staff["LAB"] = as_role("PARACLINICAL", paraclinical_type="LAB")
    staff["IMAGING"] = as_role("PARACLINICAL", paraclinical_type="IMAGING")
    return staff


def _twice(api, url, body, version):
    """The first write from `version` wins; repeating it is stale."""
    ok(api.put(url, {**body, "version": version}))
    err(api.put(url, {**body, "version": version}), 409, "STALE_VERSION")


def _encounter(world):
    return ready_for_doctor(world["RECEPTIONIST"], world["NURSE"], world["DOCTOR"])


def _order(world, enc, service):
    [order] = ok(world["DOCTOR"].post(f"/encounters/{enc['id']}/orders", {"service_codes": [service]}), 201)
    return order


def account(world):
    admin = world["ADMIN"]
    body = {"username": "kt.moi", "password": "secret123", "full_name": "KT", "role": "NURSE"}
    acc = ok(admin.post("/accounts", body), 201)
    _twice(admin, f"/accounts/{acc['id']}", {**body, "full_name": "Đã sửa"}, acc["version"])


def patient(world):
    rc = world["RECEPTIONIST"]
    p = new_patient(rc)
    _twice(rc, f"/patients/{p['id']}", {k: p[k] for k in PATIENT_KEYS} | {"address": "Q1"}, p["version"])


def history(world):
    nurse = world["NURSE"]
    p = new_patient(world["RECEPTIONIST"])
    body = {"category": "HABIT", "name": "Hút thuốc"}
    row = ok(nurse.post(f"/patients/{p['id']}/history", body), 201)
    _twice(nurse, f"/history/{row['id']}", {**body, "note": "đã sửa"}, row["version"])


def encounter(world):
    rc = world["RECEPTIONIST"]
    enc = _encounter(world)
    body = {"chief_complaint": "Ho", "is_priority": True}
    _twice(rc, f"/encounters/{enc['id']}", body, ok(rc.get(f"/encounters/{enc['id']}"))["version"])


def vitals(world):
    nurse = world["NURSE"]
    enc = _encounter(world)
    [row] = ok(nurse.get(f"/encounters/{enc['id']}/vitals"))
    _twice(nurse, f"/vitals/{row['id']}", {**VITALS, "pulse": 90}, row["version"])


def examination(world):
    doctor = world["DOCTOR"]
    url = f"/encounters/{_encounter(world)['id']}/examination"
    row = ok(doctor.put(url, {"symptoms": "Sốt"}))
    err(doctor.put(url, {"symptoms": "không biết đã có bản ghi"}), 409, "STALE_VERSION")
    _twice(doctor, url, {"symptoms": "Ho"}, row["version"])


def diagnosis(world):
    doctor = world["DOCTOR"]
    dx = final_dx(doctor, _encounter(world)["id"])
    _twice(doctor, f"/diagnoses/{dx['id']}", {"icd10_code": "J03", "type": "FINAL"}, dx["version"])


def prescription(world):
    doctor = world["DOCTOR"]
    enc = _encounter(world)
    dx = final_dx(doctor, enc["id"])
    line = {"drug_code": "D001", "dosage": "1 viên", "route": "Uống", "frequency": "2 lần/ngày",
            "duration_days": 5, "quantity": 10}
    body = {"diagnosis_id": dx["id"], "items": [line]}
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", body), 201)
    _twice(doctor, f"/prescriptions/{rx['id']}", {**body, "note": "Sau ăn"}, rx["version"])


def order(world):
    row = _order(world, _encounter(world), "XN002")
    _twice(world["DOCTOR"], f"/orders/{row['id']}", {"service_code": "XN003"}, row["version"])


def lab_result(world):
    lab = world["LAB"]
    url = f"/orders/{_order(world, _encounter(world), 'XN002')['id']}/lab-result"
    body = {"items": [{"loinc_internal_code": "GLU", "value": 5}]}
    first = ok(lab.put(url, body))  # nothing saved yet: no version needed
    assert first["version"] == 2
    err(lab.put(url, body), 409, "STALE_VERSION")  # a colleague who never saw that draft
    _twice(lab, url, body, first["version"])


def imaging_result(world):
    imaging = world["IMAGING"]
    order_id = _order(world, _encounter(world), "HA001")["id"]
    url = f"/orders/{order_id}/imaging-result"
    ok(imaging.post(f"{url}/images", files={"file": ("a.png", io.BytesIO(b"\x89PNG"), "image/png")}), 201)
    assert ok(imaging.get(f"/orders/{order_id}/result"))["imaging"]["version"] == 1  # uploading is not saving
    first = ok(imaging.put(url, {"conclusion": "Nháp"}))
    assert first["version"] == 2
    err(imaging.put(url, {"conclusion": "đè lên"}), 409, "STALE_VERSION")
    _twice(imaging, url, {"conclusion": "Phổi sáng"}, first["version"])
    assert ok(imaging.get(f"/orders/{order_id}/result"))["imaging"]["conclusion"] == "Phổi sáng"


CASES = {
    "/api/accounts/{account_id}": account,
    "/api/patients/{patient_id}": patient,
    "/api/history/{history_id}": history,
    "/api/encounters/{encounter_id}": encounter,
    "/api/vitals/{vitals_id}": vitals,
    "/api/encounters/{encounter_id}/examination": examination,
    "/api/diagnoses/{diagnosis_id}": diagnosis,
    "/api/prescriptions/{prescription_id}": prescription,
    "/api/orders/{order_id}": order,
    "/api/orders/{order_id}/lab-result": lab_result,
    "/api/orders/{order_id}/imaging-result": imaging_result,
}


def test_every_update_route_has_a_case():
    routes = {path for path, ops in app.openapi()["paths"].items() if "put" in ops or "patch" in ops}
    assert routes == set(CASES)


@pytest.mark.parametrize("path", CASES)
def test_stale_update_is_rejected(world, path):
    CASES[path](world)
