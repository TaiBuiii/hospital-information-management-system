"""The December 2026 revision of the report: SpO2, patient status, cancellable prescriptions, final Locked accounts."""

import pytest

from tests.conftest import err, ok
from tests.helpers import VITALS, final_dx, new_patient, ready_for_doctor, register

LINE = {"drug_code": "D001", "dosage": "1 viên", "quantity": 10, "instructions": "Uống sau ăn"}


@pytest.fixture
def visit(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    return reception, nurse, doctor, ready_for_doctor(reception, nurse, doctor)


# ---------- SpO2 ----------
@pytest.mark.parametrize("value", [49, 101, 0, -1])
def test_spo2_outside_50_to_100_is_rejected(as_role, value):
    reception, nurse = as_role("RECEPTIONIST"), as_role("NURSE")
    enc = register(reception, new_patient(reception)["id"])
    err(nurse.post(f"/encounters/{enc['id']}/vitals", {**VITALS, "spo2": value}), 422, "VALIDATION_ERROR")


def test_spo2_is_optional_stored_and_clearable(as_role):
    reception, nurse = as_role("RECEPTIONIST"), as_role("NURSE")
    enc = register(reception, new_patient(reception)["id"])
    without = ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    assert without["spo2"] is None
    with_spo2 = ok(nurse.put(f"/vitals/{without['id']}", {**VITALS, "spo2": 97, "version": without["version"]}))
    assert with_spo2["spo2"] == 97
    cleared = ok(nurse.put(f"/vitals/{without['id']}", {**VITALS, "spo2": None, "version": with_spo2["version"]}))
    assert cleared["spo2"] is None
    for edge in (50, 100):
        row = ok(nurse.put(f"/vitals/{without['id']}", {**VITALS, "spo2": edge, "version": cleared["version"]}))
        assert row["spo2"] == edge
        cleared = row


def test_statistics_carry_spo2_per_measurement(visit, as_role):
    reception, nurse, doctor, enc = visit
    row = ok(nurse.get(f"/encounters/{enc['id']}/vitals"))[0]
    ok(nurse.put(f"/vitals/{row['id']}", {**VITALS, "spo2": 96, "version": row["version"]}))
    stats = ok(doctor.get(f"/patients/{enc['patient']['id']}/statistics"))
    assert [v["spo2"] for v in stats["vitals"]] == [96]


# ---------- patient status: Alive -> Deceased ----------
def test_patient_is_alive_until_a_death_disposition(visit):
    reception, nurse, doctor, enc = visit
    pid = enc["patient"]["id"]
    assert ok(reception.get(f"/patients/{pid}"))["status"] == "ALIVE"
    final_dx(doctor, enc["id"])
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "DEATH"}]}), 201)
    assert ok(reception.get(f"/patients/{pid}"))["status"] == "DECEASED"
    err(reception.post("/encounters", {"patient_id": pid, "department_id": enc["department"]["id"],
                                       "chief_complaint": "Khám"}), 409, "PATIENT_DECEASED")


def test_other_dispositions_keep_the_patient_alive(visit):
    reception, nurse, doctor, enc = visit
    final_dx(doctor, enc["id"])
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "ADMISSION"}]}), 201)
    assert ok(reception.get(f"/patients/{enc['patient']['id']}"))["status"] == "ALIVE"


# ---------- prescriptions: Ordered -> Cancelled ----------
def test_prescription_can_be_cancelled_once(visit):
    *_, doctor, enc = visit
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [LINE]}), 201)
    assert rx["status"] == "ORDERED"
    cancelled = ok(doctor.post(f"/prescriptions/{rx['id']}/cancel"))
    assert cancelled["status"] == "CANCELLED" and cancelled["version"] == rx["version"] + 1
    err(doctor.post(f"/prescriptions/{rx['id']}/cancel"), 409, "PRESCRIPTION_CANCELLED")
    err(doctor.put(f"/prescriptions/{rx['id']}", {"items": [LINE], "version": cancelled["version"]}),
        409, "PRESCRIPTION_CANCELLED")
    # it stays in the record, now marked as cancelled
    [listed] = ok(doctor.get(f"/encounters/{enc['id']}/prescriptions"))
    assert listed["status"] == "CANCELLED"


def test_cancelled_prescription_does_not_count_nor_allow_discharge(visit):
    reception, nurse, doctor, enc = visit
    final_dx(doctor, enc["id"])
    discharge = {"items": [{"type": "DISCHARGED_WITH_RX"}]}
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [LINE]}), 201)
    ok(doctor.post(f"/prescriptions/{rx['id']}/cancel"))
    err(doctor.post(f"/encounters/{enc['id']}/dispositions", discharge), 409, "PRESCRIPTION_REQUIRED")
    assert ok(doctor.get(f"/patients/{enc['patient']['id']}/statistics"))["total_prescriptions"] == 0
    ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [LINE]}), 201)
    assert ok(doctor.get(f"/patients/{enc['patient']['id']}/statistics"))["total_prescriptions"] == 1
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", discharge), 201)


def test_only_doctors_cancel_prescriptions(visit, as_role):
    *_, doctor, enc = visit
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [LINE]}), 201)
    for role in ("NURSE", "RECEPTIONIST", "ADMIN"):
        err(as_role(role).post(f"/prescriptions/{rx['id']}/cancel"), 403, "FORBIDDEN")
    assert ok(doctor.get(f"/encounters/{enc['id']}/prescriptions"))[0]["status"] == "ORDERED"


def test_after_completion_only_the_attending_doctor_may_cancel(visit, as_role):
    *_, doctor, enc = visit
    final_dx(doctor, enc["id"])
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [LINE]}), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "DISCHARGED_WITH_RX"}]}), 201)
    err(as_role("DOCTOR").post(f"/prescriptions/{rx['id']}/cancel"), 403, "RECORD_LOCKED")
    assert ok(doctor.post(f"/prescriptions/{rx['id']}/cancel"))["status"] == "CANCELLED"


# ---------- accounts: Locked is final ----------
def test_a_locked_account_cannot_be_unlocked_or_edited(as_role, client):
    admin = as_role("ADMIN")
    acc = ok(admin.post("/accounts", {"username": "tam.khoa", "full_name": "Tạm Khóa", "role": "NURSE",
                                       "password": "secret123"}), 201)
    assert acc["status"] == "ACTIVE"
    locked = ok(admin.post(f"/accounts/{acc['id']}/lock"))
    assert locked["status"] == "LOCKED"
    assert admin.post(f"/accounts/{acc['id']}/unlock").status_code in (404, 405)
    body = {"username": "tam.khoa", "full_name": "Đổi Tên", "role": "NURSE", "version": locked["version"]}
    err(admin.put(f"/accounts/{acc['id']}", body), 409, "ACCOUNT_LOCKED_READONLY")
    shown = next(a for a in ok(admin.get("/accounts", params={"size": 200}))["items"] if a["id"] == acc["id"])
    assert shown["status"] == "LOCKED" and shown["full_name"] == "Tạm Khóa"


def test_account_update_ignores_a_status_field(as_role):
    admin = as_role("ADMIN")
    acc = ok(admin.post("/accounts", {"username": "van.hanh", "full_name": "Vận Hành", "role": "NURSE",
                                       "password": "secret123"}), 201)
    row = ok(admin.put(f"/accounts/{acc['id']}", {"username": "van.hanh", "full_name": "Vận Hành 2", "role": "NURSE",
                                                   "status": "LOCKED", "version": acc["version"]}))
    assert row["status"] == "ACTIVE" and row["full_name"] == "Vận Hành 2"
