from datetime import timedelta

from app.core.clock import local_today
from tests.conftest import err, ok
from tests.helpers import VITALS, new_patient, register


def test_patient_crud_and_search(as_role):
    rc = as_role("RECEPTIONIST")
    p = new_patient(rc, surname="Trần Thị", forename="Ánh", phone="")
    assert p["phone"] is None and p["full_name"] == "Trần Thị Ánh"
    err(rc.post("/patients", {k: p[k] for k in ("cccd", "surname", "forename", "dob", "gender")}), 409,
        "CCCD_EXISTS")

    # unaccented, case-insensitive name search; pid and cccd prefix search
    for q in ("tran thi anh", "ÁNH", p["pid"], p["cccd"][:6]):
        assert p["id"] in {x["id"] for x in ok(rc.get("/patients", params={"q": q}))["items"]}, q

    body = {k: p[k] for k in ("cccd", "surname", "forename", "dob", "gender")}
    upd = ok(rc.put(f"/patients/{p['id']}", {**body, "address": "12 Lê Lợi", "version": p["version"]}))
    assert upd["address"] == "12 Lê Lợi" and upd["version"] == p["version"] + 1
    err(rc.put(f"/patients/{p['id']}", {**body, "version": p["version"]}), 409, "STALE_VERSION")


def test_patient_validation(as_role):
    rc = as_role("RECEPTIONIST")
    future = (local_today() + timedelta(days=1)).isoformat()
    body = err(rc.post("/patients", {"cccd": "123", "surname": "A", "forename": "B", "dob": future,
                                     "gender": "MALE", "phone": "abc"}), 422, "VALIDATION_ERROR")
    assert {"cccd", "dob", "phone"} <= set(body["error"]["fields"])
    err(rc.get("/patients/999999"), 404, "NOT_FOUND")


def test_medical_history_rules(as_role):
    rc, doctor = as_role("RECEPTIONIST"), as_role("DOCTOR")
    p = new_patient(rc)
    url = f"/patients/{p['id']}/history"
    err(doctor.post(url, {"category": "ALLERGY", "name": "Dị ứng"}), 422)
    err(doctor.post(url, {"category": "PERSONAL", "name": "Tăng huyết áp"}), 422)
    allergy = ok(doctor.post(url, {"category": "ALLERGY", "name": "Dị ứng Penicillin",
                                   "ingredient_code": "PENI"}), 201)
    ok(doctor.post(url, {"category": "FAMILY", "name": "Mẹ tăng huyết áp", "icd10_code": "I10"}), 201)
    habit = ok(doctor.post(url, {"category": "HABIT", "name": "Hút thuốc", "icd10_code": "Z72.0"}), 201)
    assert habit["icd10"] is None  # habits never carry codes
    assert len(ok(doctor.get(url))) == 3
    assert len(ok(doctor.get(url, params={"category": "ALLERGY"}))) == 1
    upd = ok(doctor.put(f"/history/{allergy['id']}", {"category": "ALLERGY", "name": "Dị ứng Penicillin",
                                                      "ingredient_code": "PENI", "status": "RESOLVED",
                                                      "version": allergy["version"]}))
    assert upd["status"] == "RESOLVED"


def test_register_encounter_rules(as_role):
    rc, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    p = new_patient(rc)
    err(rc.post("/encounters", {"patient_id": p["id"], "department_id": 99999, "chief_complaint": "x"}), 404)
    enc = register(rc, p["id"])
    err(rc.post("/encounters", {"patient_id": p["id"], "department_id": enc["department"]["id"],
                                "chief_complaint": "Lại"}), 409, "OPEN_ENCOUNTER_EXISTS")
    no_ins = new_patient(rc)
    err(rc.post("/encounters", {"patient_id": no_ins["id"], "department_id": enc["department"]["id"],
                                "chief_complaint": "x", "insurance_used": True}), 409, "INSURANCE_INVALID")
    # doctor cannot start before vitals
    err(doctor.post(f"/encounters/{enc['id']}/start"), 409, "INVALID_TRANSITION")
    # vitals validation: diastolic must be below systolic
    err(nurse.post(f"/encounters/{enc['id']}/vitals", {**VITALS, "diastolic_bp": 130}), 422)
    v = ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    v2 = ok(nurse.put(f"/vitals/{v['id']}", {**VITALS, "weight_kg": 80, "version": v["version"]}))
    assert v2["bmi"] == 27.7
    # search by status
    found = ok(rc.get("/encounters", params={"status": "WAITING_EXAM", "patient_id": p["id"]}))
    assert [e["id"] for e in found["items"]] == [enc["id"]]


def test_catalog_search(as_role):
    doctor = as_role("DOCTOR")
    assert any(i["code"] == "I10" for i in ok(doctor.get("/catalog/icd10", params={"q": "tang huyet ap"})))
    assert any(d["code"] == "D001" for d in ok(doctor.get("/catalog/drugs", params={"q": "paracetamol"})))
    assert {s["type"] for s in ok(doctor.get("/catalog/services", params={"type": "IMAGING"}))} == {"IMAGING"}
    loincs = ok(doctor.get("/catalog/loinc", params={"service_code": "XN006"}))
    assert {lo["internal_code"] for lo in loincs} == {"CHOL", "TG", "HDL", "LDL"}


def test_reports_summary(as_role):
    rc, admin = as_role("RECEPTIONIST"), as_role("ADMIN")
    register(rc, new_patient(rc)["id"])
    rep = ok(admin.get("/reports/summary"))
    assert len(rep["encounters_per_day"]) == 14
    assert rep["encounters_per_day"][-1]["count"] >= 1
    assert any(d["count"] >= 1 for d in rep["encounters_per_department"])
    err(admin.get("/reports/summary", params={"date_from": "2026-02-01", "date_to": "2026-01-01"}), 422,
        "INVALID_RANGE")
