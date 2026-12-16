"""List filters must really filter; "today" must be the hospital's day, not UTC's."""

from sqlalchemy import text

from app.core.config import settings
from tests.conftest import ok
from tests.helpers import VITALS, new_patient, register


def test_encounter_status_filter(as_role):
    rc, nurse = as_role("RECEPTIONIST"), as_role("NURSE")
    waiting = register(rc, new_patient(rc)["id"])
    registered = register(rc, new_patient(rc)["id"])
    ok(nurse.post(f"/encounters/{waiting['id']}/vitals", VITALS), 201)

    def ids(*statuses):
        return {e["id"] for e in ok(rc.get("/encounters", params={"status": list(statuses)}))["items"]}

    assert ids("WAITING_EXAM") == {waiting["id"]}
    assert ids("REGISTERED") == {registered["id"]}
    assert ids("REGISTERED", "WAITING_EXAM") == {waiting["id"], registered["id"]}
    assert ids("COMPLETED") == set()


def test_worklist_status_filter(as_role):
    rc, nurse, doctor, lab = (as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR"),
                              as_role("PARACLINICAL"))
    enc = register(rc, new_patient(rc)["id"])
    ok(nurse.post(f"/encounters/{enc['id']}/vitals", VITALS), 201)
    ok(doctor.post(f"/encounters/{enc['id']}/start"))
    first, second = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002", "XN003"]}), 201)
    ok(lab.post(f"/orders/{first['id']}/receive"))

    def ids(status):
        return {o["id"] for o in ok(lab.get("/orders/worklist", params={"status": status}))["items"]}

    assert ids("RECEIVED") == {first["id"]}
    assert ids("ORDERED") == {second["id"]}
    assert ids("COMPLETED") == set()


def test_database_session_uses_hospital_timezone(db):
    assert db.execute(text("show timezone")).scalar() == settings.timezone
