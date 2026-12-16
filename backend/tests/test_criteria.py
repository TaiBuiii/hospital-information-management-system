"""Rules from docs/TASKS.md that the flow tests only pass through: boundaries, rejections, searches."""

from datetime import date, timedelta

import pytest

from app.core.clock import local_today
from app.core.config import settings
from tests.conftest import err, ok
from tests.helpers import VITALS, final_dx, new_patient, ready_for_doctor, register

LINE = {"drug_code": "D001", "dosage": "1 viên", "route": "Uống", "frequency": "2 lần/ngày",
        "duration_days": 5, "quantity": 10}


@pytest.fixture
def visit(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    return reception, nurse, doctor, ready_for_doctor(reception, nurse, doctor)


def test_one_edit_is_one_audit_row_with_the_exact_diff(as_role):
    rc, admin = as_role("RECEPTIONIST"), as_role("ADMIN")
    p = new_patient(rc, address="Cũ")
    body = {k: p[k] for k in ("cccd", "surname", "forename", "dob", "gender", "phone")}
    ok(rc.put(f"/patients/{p['id']}", {**body, "address": "Mới", "version": p["version"]}))
    rows = ok(admin.get("/audit", params={"entity": "patient", "entity_id": p["id"]}))["items"]
    [update] = [r for r in rows if r["action"] == "UPDATE"]
    assert update["changes"] == {"address": ["Cũ", "Mới"]}
    assert update["actor_id"] == rc.user.id


def test_age_counts_completed_years(as_role):
    rc = as_role("RECEPTIONIST")
    today = local_today()
    birthday = today.replace(year=today.year - 30, day=min(today.day, 28))
    assert new_patient(rc, dob=birthday.isoformat())["age"] == 30
    not_yet = birthday + timedelta(days=4)  # turns 30 later this week
    assert new_patient(rc, dob=not_yet.isoformat())["age"] == 29
    assert new_patient(rc, dob=today.isoformat())["age"] == 0


@pytest.mark.parametrize(("field", "low", "high"), [("pulse", 20, 250), ("temperature", 30, 45)])
def test_vital_sign_limits(as_role, field, low, high):
    rc, nurse = as_role("RECEPTIONIST"), as_role("NURSE")
    url = f"/encounters/{register(rc, new_patient(rc)['id'])['id']}/vitals"
    for bad in (low - 1, high + 1):
        body = err(nurse.post(url, {**VITALS, field: bad}), 422, "VALIDATION_ERROR")
        assert field in body["error"]["fields"]
    for edge in (low, high):
        ok(nurse.post(url, {**VITALS, field: edge}), 201)


def test_diagnoses_are_found_by_code_and_by_name(visit):
    *_, doctor, enc = visit
    url = f"/encounters/{enc['id']}/diagnoses"
    final_dx(doctor, enc["id"], "J02")
    second = ok(doctor.post(url, {"icd10_code": "I10", "type": "PROVISIONAL"}), 201)
    assert second["is_primary"] is False
    for q, code in (("I10", "I10"), ("tang huyet ap", "I10"), ("J0", "J02")):
        assert [d["icd10"]["code"] for d in ok(doctor.get(url, params={"q": q}))] == [code], q


def test_prescription_needs_a_diagnosis_and_complete_lines(visit):
    reception, nurse, doctor, enc = visit
    url = f"/encounters/{enc['id']}/prescriptions"
    err(doctor.post(url, {"items": [LINE]}), 422, "VALIDATION_ERROR")  # no diagnosis chosen
    elsewhere = ready_for_doctor(reception, nurse, doctor)
    foreign = final_dx(doctor, elsewhere["id"])
    err(doctor.post(url, {"diagnosis_id": foreign["id"], "items": [LINE]}), 422, "DIAGNOSIS_NOT_IN_ENCOUNTER")

    dx = final_dx(doctor, enc["id"])
    body = {"diagnosis_id": dx["id"]}
    err(doctor.post(url, {**body, "items": []}), 422, "VALIDATION_ERROR")
    for bad in ({"dosage": ""}, {"route": " "}, {"frequency": ""}, {"duration_days": 0}, {"quantity": -1}):
        err(doctor.post(url, {**body, "items": [LINE, {**LINE, **bad}]}), 422, "VALIDATION_ERROR")
    err(doctor.post(url, {**body, "items": [{**LINE, "drug_code": "KHONG-CO"}]}), 404, "NOT_FOUND")
    assert ok(doctor.get(url)) == []  # nothing half-saved


def test_medication_history_spans_encounters(visit):
    reception, nurse, doctor, enc = visit
    patient_id = enc["patient"]["id"]
    second = register(reception, patient_id, dept="TIM")
    ok(nurse.post(f"/encounters/{second['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{second['id']}/start"))
    for encounter_id, drug in ((enc["id"], "D001"), (second["id"], "D002")):
        dx = final_dx(doctor, encounter_id)
        ok(doctor.post(f"/encounters/{encounter_id}/prescriptions",
                       {"diagnosis_id": dx["id"], "items": [{**LINE, "drug_code": drug}]}), 201)
    history = ok(doctor.get(f"/patients/{patient_id}/prescriptions"))
    assert {i["drug"]["code"] for rx in history for i in rx["items"]} == {"D001", "D002"}


@pytest.mark.parametrize(("value", "flag"), [(3.9, "L"), (4.0, "N"), (10.0, "N"), (10.1, "H")])
def test_reference_bounds_are_normal(visit, as_role, value, flag):
    *_, doctor, enc = visit
    lab = as_role("PARACLINICAL", paraclinical_type="LAB")
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN001"]}), 201)
    result = ok(lab.put(f"/orders/{order['id']}/lab-result",
                        {"items": [{"loinc_internal_code": "WBC", "value": value}]}))  # range 4.0–10.0
    assert [i["flag"] for i in result["items"]] == [flag]


def test_report_of_an_empty_period_is_all_zero(as_role):
    admin = as_role("ADMIN")
    day = date(2000, 1, 1).isoformat()
    report = ok(admin.get("/reports/summary", params={"date_from": day, "date_to": day}))
    assert report["total_encounters"] == 0 and report["total_orders"] == 0
    assert report["encounters_per_day"] == [{"date": day, "count": 0}]
    assert report["top_services"] == []
    assert all(d["count"] == 0 for d in report["encounters_per_department"])


def test_upload_over_the_size_limit_is_refused(visit, as_role):
    *_, doctor, enc = visit
    imaging = as_role("PARACLINICAL", paraclinical_type="IMAGING")
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["HA001"]}), 201)
    data = b"0" * (settings.max_upload_mb * 1024 * 1024 + 1)
    err(imaging.post(f"/orders/{order['id']}/imaging-result/images", files={"file": ("a.png", data, "image/png")}),
        422, "FILE_TOO_LARGE")
    assert ok(doctor.get(f"/orders/{order['id']}"))["status"] == "ORDERED"  # a refused file starts nothing


@pytest.mark.parametrize("q", ["dai thao duong", "ĐÁI THÁO", "E11"])
def test_diagnosis_catalog_ignores_case_and_accents(as_role, q):
    found = ok(as_role("DOCTOR").get("/catalog/icd10", params={"q": q}))
    assert any(i["code"].startswith("E11") for i in found), found
