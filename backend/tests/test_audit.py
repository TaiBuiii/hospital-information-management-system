"""The audit trail must say who did what, including rows that disappear."""

from sqlalchemy import text

from tests.conftest import ok
from tests.helpers import final_dx, ready_for_doctor


def _actions(db, entity: str) -> list[str]:
    sql = text("select action from audit_log where entity=:e order by id")
    return list(db.execute(sql, {"e": entity}).scalars())


def test_rows_replaced_or_removed_are_audited(as_role, db):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    lab = as_role("PARACLINICAL", paraclinical_type="LAB")
    enc = ready_for_doctor(reception, nurse, doctor)
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}), 201)

    url = f"/orders/{order['id']}/lab-result"
    draft = ok(lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 5}]}))
    ok(lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 9}], "submit": True,
                     "version": draft["version"]}))
    assert _actions(db, "lab_result_item") == ["INSERT", "DELETE", "INSERT"]

    dx = final_dx(doctor, enc["id"])
    line = {"drug_code": "D001", "dosage": "1 viên", "route": "Uống", "frequency": "2 lần/ngày",
            "duration_days": 5, "quantity": 10}
    rx = ok(doctor.post(f"/encounters/{enc['id']}/prescriptions",
                        {"diagnosis_id": dx["id"], "items": [line, {**line, "drug_code": "D002"}]}), 201)
    ok(doctor.put(f"/prescriptions/{rx['id']}",
                  {"diagnosis_id": dx["id"], "items": [line], "version": rx["version"]}))
    actions = _actions(db, "prescription_item")
    assert actions.count("DELETE") == 2 and actions.count("INSERT") == 3


def test_audit_shows_who_and_what(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR", full_name="BS. Kiểm Tra")
    lab = as_role("PARACLINICAL", paraclinical_type="LAB")
    admin = as_role("ADMIN")
    enc = ready_for_doctor(reception, nurse, doctor)
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}), 201)
    ok(lab.put(f"/orders/{order['id']}/lab-result",
               {"items": [{"loinc_internal_code": "GLU", "value": 9}], "submit": True}))

    [started] = [r for r in ok(admin.get(f"/audit?entity=encounter&entity_id={enc['id']}"))["items"]
                 if "attending_doctor_id" in r["changes"] and r["action"] == "UPDATE"]
    assert started["actor_name"] == "BS. Kiểm Tra" and started["actor_username"] == doctor.user.username

    # the status the database trigger set is in the trail too
    trail = ok(admin.get(f"/audit?entity=paraclinical_order&entity_id={order['id']}"))["items"]
    changes = [r["changes"] for r in trail]
    assert {"status": ["RECEIVED", "COMPLETED"]} in changes

    [item] = ok(admin.get("/audit?entity=lab_result_item"))["items"]
    assert item["changes"]["flag"] == "H"  # computed by the database, not by the request

    # every timestamp inside the changes is in the hospital's time zone
    [submitted] = ok(admin.get("/audit?entity=lab_result"))["items"]
    assert submitted["changes"]["submitted_at"].endswith("+07:00")


def test_dispositions_keep_the_order_they_were_chosen_in(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    enc = ready_for_doctor(reception, nurse, doctor)
    final_dx(doctor, enc["id"])
    url = f"/encounters/{enc['id']}/dispositions"
    chosen = ["ADMISSION", "FOLLOW_UP"]
    ok(doctor.post(url, {"items": [{"type": "ADMISSION"},
                                   {"type": "FOLLOW_UP", "follow_up_date": "2099-01-01"}]}), 201)
    assert [d["type"] for d in ok(doctor.get(url))] == chosen
    record = ok(doctor.get(f"/patients/{enc['patient']['id']}/record"))
    assert [d["type"] for d in record["encounters"][0]["dispositions"]] == chosen
