"""The overall record only shows each role what the permission matrix lets it read (docs/TASKS.md)."""

from tests.conftest import err, ok
from tests.helpers import final_dx, ready_for_doctor


def test_record_hides_what_the_role_may_not_read(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    enc = ready_for_doctor(reception, nurse, doctor)
    pid = enc["patient"]["id"]
    ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}), 201)
    final_dx(doctor, enc["id"])
    line = {"drug_code": "D001", "dosage": "1 viên", "quantity": 10, "instructions": "Uống sau ăn"}
    ok(doctor.post(f"/encounters/{enc['id']}/prescriptions", {"items": [line]}), 201)
    ok(doctor.post(f"/orders/{ok(doctor.get(f'/encounters/{enc['id']}/orders'))[0]['id']}/cancel"))
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "ADMISSION"}]}), 201)

    [full] = ok(doctor.get(f"/patients/{pid}/record"))["encounters"]
    assert len(full["orders"]) == len(full["prescriptions"]) == len(full["dispositions"]) == 1

    [seen] = ok(nurse.get(f"/patients/{pid}/record"))["encounters"]
    assert seen["diagnoses"] and seen["vitals"]  # allowed
    assert seen["orders"] == seen["prescriptions"] == seen["dispositions"] == []
    err(nurse.get(f"/encounters/{enc['id']}/dispositions"), 403, "FORBIDDEN")
