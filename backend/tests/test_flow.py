"""End-to-end outpatient flow through the API: reception -> nurse -> doctor -> paraclinical -> disposition."""

import io

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from tests.conftest import err, ok
from tests.helpers import VITALS, final_dx, new_patient, register


def test_full_outpatient_flow(as_role, db):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    lab = as_role("PARACLINICAL", paraclinical_type="LAB")
    imaging = as_role("PARACLINICAL", paraclinical_type="IMAGING")

    # reception: patient + encounter
    p = new_patient(reception, insurance_number="DN4791234567890", insurance_expiry="2099-12-31")
    assert p["pid"].startswith("BN") and len(p["pid"]) == 10
    enc = register(reception, p["id"], insurance_used=True)
    assert enc["status"] == "REGISTERED" and enc["queue_number"] == 1
    assert enc["code"].endswith("-NOI-001")
    enc2 = register(reception, new_patient(reception)["id"])
    assert enc2["queue_number"] == 2
    eid = enc["id"]

    # nurse: vitals -> WAITING_EXAM, BMI computed by the database
    v = ok(nurse.post(f"/encounters/{eid}/vitals", VITALS), 201)
    assert v["bmi"] == 22.5
    assert ok(nurse.get(f"/encounters/{eid}"))["status"] == "WAITING_EXAM"

    # doctor: start, examine, provisional diagnosis, order lab + imaging
    enc = ok(doctor.post(f"/encounters/{eid}/start"))
    assert enc["status"] == "IN_PROGRESS" and enc["attending_doctor"]["id"] == doctor.user.id
    ok(doctor.put(f"/encounters/{eid}/examination", {"symptoms": "Sốt", "findings": "Họng đỏ"}))
    dx = ok(doctor.post(f"/encounters/{eid}/diagnoses", {"icd10_code": "J02", "type": "PROVISIONAL"}), 201)
    assert dx["is_primary"] is True  # first diagnosis becomes primary
    orders = ok(doctor.post(f"/encounters/{eid}/orders", {"service_codes": ["XN001", "HA001"]}), 201)
    assert ok(doctor.get(f"/encounters/{eid}"))["status"] == "WAITING_RESULTS"
    lab_order = next(o for o in orders if o["type"] == "LAB")
    img_order = next(o for o in orders if o["type"] == "IMAGING")

    # lab technician only sees lab orders
    wl = ok(lab.get("/orders/worklist"))
    assert {o["type"] for o in wl["items"]} == {"LAB"}
    assert lab_order["id"] in {o["id"] for o in wl["items"]}
    err(lab.post(f"/orders/{img_order['id']}/receive"), 403)
    ok(lab.post(f"/orders/{lab_order['id']}/receive"))
    items = [{"loinc_internal_code": "WBC", "value": 15.2}, {"loinc_internal_code": "HGB", "value": 135},
             {"loinc_internal_code": "PLT", "value": 90}]
    draft = ok(lab.put(f"/orders/{lab_order['id']}/lab-result", {"items": items}))
    assert draft["submitted_at"] is None
    assert ok(lab.get(f"/orders/{lab_order['id']}"))["status"] == "IN_PROGRESS"
    # doctor cannot see an unsubmitted result
    assert ok(doctor.get(f"/orders/{lab_order['id']}/result"))["lab"] is None
    submit = {"items": items, "conclusion": "Tăng BC", "submit": True, "version": draft["version"]}
    res = ok(lab.put(f"/orders/{lab_order['id']}/lab-result", submit))
    flags = {i["loinc"]["internal_code"]: i["flag"] for i in res["items"]}
    assert flags == {"WBC": "H", "HGB": "N", "PLT": "L"}
    assert ok(lab.get(f"/orders/{lab_order['id']}"))["status"] == "COMPLETED"
    assert ok(doctor.get(f"/encounters/{eid}"))["status"] == "WAITING_RESULTS"  # imaging still open

    # imaging: submit without image is rejected, then upload + submit
    err(imaging.put(f"/orders/{img_order['id']}/imaging-result", {"conclusion": "Bình thường", "submit": True}),
        422, "IMAGING_INCOMPLETE")
    err(imaging.post(f"/orders/{img_order['id']}/imaging-result/images",
                     files={"file": ("x.exe", io.BytesIO(b"MZ"), "application/octet-stream")}), 422)
    img = ok(imaging.post(f"/orders/{img_order['id']}/imaging-result/images",
                          files={"file": ("phoi.png", io.BytesIO(b"\x89PNG\r\n\x1a\nfake"), "image/png")}), 201)
    assert imaging.get(f"/imaging-images/{img['id']}/file").status_code == 200
    ok(imaging.put(f"/orders/{img_order['id']}/imaging-result", {"conclusion": "Phổi sáng", "submit": True}))
    assert ok(doctor.get(f"/encounters/{eid}"))["status"] == "RESULTS_REVIEW"
    result = ok(doctor.get(f"/orders/{img_order['id']}/result"))
    assert result["imaging"]["conclusion"] == "Phổi sáng" and len(result["imaging"]["images"]) == 1

    # disposition requires FINAL primary diagnosis and a prescription for DISCHARGED_WITH_RX
    discharge = {"items": [{"type": "DISCHARGED_WITH_RX"}]}
    err(doctor.post(f"/encounters/{eid}/dispositions", discharge), 409, "FINAL_DIAGNOSIS_REQUIRED")
    ok(doctor.put(f"/diagnoses/{dx['id']}", {"icd10_code": "J03", "type": "FINAL", "is_primary": True,
                                             "version": dx["version"]}))
    err(doctor.post(f"/encounters/{eid}/dispositions", discharge), 409, "PRESCRIPTION_REQUIRED")
    rx = ok(doctor.post(f"/encounters/{eid}/prescriptions", {
        "diagnosis_id": dx["id"],
        "items": [{"drug_code": "D005", "dosage": "1 viên", "route": "Uống", "frequency": "2 lần/ngày",
                   "duration_days": 7, "quantity": 14}],
    }), 201)
    assert rx["items"][0]["strength"] == "875mg/125mg"
    ok(doctor.post(f"/encounters/{eid}/dispositions", discharge), 201)
    enc = ok(doctor.get(f"/encounters/{eid}"))
    assert enc["status"] == "COMPLETED" and enc["completed_at"]
    err(doctor.post(f"/encounters/{eid}/dispositions", discharge), 409, "ALREADY_COMPLETED")

    # locked record: other doctors cannot edit, the attending doctor still can
    other = as_role("DOCTOR")
    err(other.put(f"/encounters/{eid}/examination", {"symptoms": "x"}), 403, "RECORD_LOCKED")
    ok(doctor.put(f"/encounters/{eid}/examination", {"symptoms": "Sốt, đau họng", "version": 1}))
    err(nurse.post(f"/encounters/{eid}/vitals", VITALS), 403, "RECORD_LOCKED")

    # EMR overview + statistics
    record = ok(doctor.get(f"/patients/{p['id']}/record"))
    assert record["patient"]["id"] == p["id"]
    stats = ok(doctor.get(f"/patients/{p['id']}/statistics"))
    assert stats["total_encounters"] == 1 and stats["total_orders"] == 2 and stats["total_prescriptions"] == 1
    assert len(ok(doctor.get(f"/patients/{p['id']}/prescriptions"))) == 1

    # audit trail records the actor
    actors = db.execute(text("select distinct actor_id from audit_log where entity='encounter' and entity_id=:i"),
                        {"i": str(eid)}).scalars().all()
    assert reception.user.id in actors and doctor.user.id in actors

    # dispositions are immutable at the database level
    with pytest.raises(DBAPIError, match="DISPOSITION_IMMUTABLE"), db.begin_nested():
        db.execute(text("update encounter_disposition set note='x' where encounter_id=:i"), {"i": eid})


def test_cancelling_last_open_order_moves_to_results_review(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    enc = register(reception, new_patient(reception)["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/start"))
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}), 201)
    err(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "ADMISSION"}]}), 409, "OPEN_ORDERS")
    assert ok(doctor.post(f"/orders/{order['id']}/cancel"))["status"] == "CANCELLED"
    assert ok(doctor.get(f"/encounters/{enc['id']}"))["status"] == "RESULTS_REVIEW"
    # a new order from RESULTS_REVIEW goes back to WAITING_RESULTS
    ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN009"]}), 201)
    assert ok(doctor.get(f"/encounters/{enc['id']}"))["status"] == "WAITING_RESULTS"


def test_received_order_cannot_be_edited_but_can_be_cancelled(as_role):
    reception, nurse, doctor, lab = (as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR"),
                                     as_role("PARACLINICAL"))
    enc = register(reception, new_patient(reception)["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/start"))
    [order] = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}), 201)
    ok(lab.post(f"/orders/{order['id']}/receive"))
    err(doctor.put(f"/orders/{order['id']}", {"service_code": "XN003", "version": order["version"] + 1}),
        409, "ORDER_NOT_EDITABLE")
    ok(doctor.post(f"/orders/{order['id']}/cancel"))
    glucose = {"items": [{"loinc_internal_code": "GLU", "value": 5}]}
    err(lab.put(f"/orders/{order['id']}/lab-result", glucose), 409, "ORDER_CANCELLED")


def test_disposition_rules(as_role, client):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    enc = register(reception, new_patient(reception)["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/start"))
    final_dx(doctor, enc["id"])
    url = f"/encounters/{enc['id']}/dispositions"
    err(doctor.post(url, {"items": [{"type": "FOLLOW_UP", "follow_up_date": "2000-01-01"}]}), 422)
    err(doctor.post(url, {"items": [{"type": "TRANSFER"}]}), 422)
    err(doctor.post(url, {"items": [{"type": "DEATH"}, {"type": "ADMISSION"}]}), 422)
    rows = ok(doctor.post(url, {"items": [{"type": "FOLLOW_UP", "follow_up_date": "2099-01-01"},
                                          {"type": "ADMISSION", "note": "Nhập viện theo dõi"}]}), 201)
    assert {r["type"] for r in rows} == {"FOLLOW_UP", "ADMISSION"}


def test_results_can_be_corrected_until_the_encounter_is_closed(as_role):
    """UC44 and the imaging equivalent: a submitted result stays editable, but never becomes empty."""
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    lab = as_role("PARACLINICAL", paraclinical_type="LAB")
    imaging = as_role("PARACLINICAL", paraclinical_type="IMAGING")
    enc = register(reception, new_patient(reception)["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/start"))
    lab_order, img_order = ok(
        doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002", "HA001"]}), 201
    )

    url = f"/orders/{lab_order['id']}/lab-result"
    sent = ok(lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 5}], "submit": True}))
    fixed = ok(lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 9}], "submit": True,
                             "version": sent["version"]}))
    assert [(i["value"], i["flag"]) for i in fixed["items"]] == [(9, "H")]
    assert ok(lab.get(f"/orders/{lab_order['id']}"))["status"] == "COMPLETED"
    assert ok(doctor.get(f"/orders/{lab_order['id']}/result"))["lab"]["items"][0]["value"] == 9

    img_url = f"/orders/{img_order['id']}/imaging-result"
    image = ok(imaging.post(f"{img_url}/images", files={"file": ("a.png", io.BytesIO(b"\x89PNG"), "image/png")}), 201)
    seen = ok(imaging.put(img_url, {"conclusion": "Phổi sáng", "submit": True}))["version"]
    err(imaging.put(img_url, {"conclusion": "", "submit": False, "version": seen}), 422, "IMAGING_INCOMPLETE")
    err(imaging.delete(f"/imaging-images/{image['id']}"), 409, "LAST_IMAGE")
    fixed = ok(imaging.put(img_url, {"conclusion": "Sửa lại", "submit": True, "version": seen}))
    assert fixed["conclusion"] == "Sửa lại"

    final_dx(doctor, enc["id"])
    ok(doctor.post(f"/encounters/{enc['id']}/dispositions", {"items": [{"type": "ADMISSION"}]}), 201)
    err(lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 1}]}), 403, "RECORD_LOCKED")
    err(imaging.put(img_url, {"conclusion": "x"}), 403, "RECORD_LOCKED")
