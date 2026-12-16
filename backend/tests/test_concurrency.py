"""Two requests at the same moment must not corrupt data (T30).

These tests commit for real (separate connections), so they clean up with TRUNCATE afterwards."""

import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from app.core.db import get_db
from app.core.security import hash_password
from app.main import app
from app.models import Account, Department
from tests.conftest import Api
from tests.helpers import VITALS, dept_id, new_patient, register

WORKERS = 8


@pytest.fixture
def live(engine):
    make_session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def _db():
        with make_session() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    with make_session() as s:
        noi = s.query(Department).filter_by(code="NOI").one()
        users = {}
        for name, role in [("c_rc", "RECEPTIONIST"), ("c_nurse", "NURSE"), ("c_doc1", "DOCTOR"),
                           ("c_doc2", "DOCTOR"), ("c_lab", "PARACLINICAL")]:
            users[name] = Account(username=name, password_hash=hash_password("secret123"), full_name=name, role=role,
                                  paraclinical_type="LAB" if role == "PARACLINICAL" else None, department_id=noi.id)
        s.add_all(users.values())
        s.commit()
    with TestClient(app) as client:
        yield {name: Api(client, u) for name, u in users.items()}
    app.dependency_overrides.clear()
    with engine.begin() as conn:
        conn.execute(text("TRUNCATE account, patient, audit_log RESTART IDENTITY CASCADE"))


def together(*calls):
    """Run the calls at the same moment and return their responses."""
    barrier = threading.Barrier(len(calls))

    def run(call):
        barrier.wait()
        return call()

    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(run, calls))


def codes(responses):
    return sorted(r.status_code for r in responses)


def test_queue_numbers_are_unique(live):
    rc = live["c_rc"]
    patients = [new_patient(rc) for _ in range(WORKERS)]
    dept = dept_id(rc)
    res = together(*[
        lambda p=p: rc.post("/encounters", {"patient_id": p["id"], "department_id": dept, "chief_complaint": "x"})
        for p in patients
    ])
    assert codes(res) == [201] * WORKERS
    assert sorted(r.json()["queue_number"] for r in res) == list(range(1, WORKERS + 1))


def test_same_patient_registered_once(live):
    rc = live["c_rc"]
    p, dept = new_patient(rc), dept_id(rc)
    body = {"patient_id": p["id"], "department_id": dept, "chief_complaint": "x"}
    assert codes(together(*[lambda: rc.post("/encounters", body)] * 4)) == [201, 409, 409, 409]


def test_same_cccd_added_once(live):
    rc = live["c_rc"]
    body = {"cccd": "079000111222", "surname": "Lê", "forename": "A", "dob": "1990-01-01", "gender": "MALE"}
    assert codes(together(*[lambda: rc.post("/patients", body)] * 4)) == [201, 409, 409, 409]


def test_stale_patient_update_is_rejected(live):
    rc = live["c_rc"]
    p = new_patient(rc)
    body = {k: p[k] for k in ("cccd", "surname", "forename", "dob", "gender")} | {"version": p["version"]}
    res = together(*[lambda a=a: rc.put(f"/patients/{p['id']}", body | {"address": a}) for a in "abcd"])
    assert codes(res) == [200, 409, 409, 409], [r.text for r in res]


def test_two_doctors_cannot_both_start_an_exam(live):
    rc, nurse = live["c_rc"], live["c_nurse"]
    enc = register(rc, new_patient(rc)["id"])
    assert nurse.post(f"/encounters/{enc['id']}/vitals", VITALS).status_code == 201
    res = together(*[lambda d=d: live[d].post(f"/encounters/{enc['id']}/start") for d in ("c_doc1", "c_doc2")])
    assert codes(res) == [200, 409], [r.text for r in res]


def test_last_two_results_submitted_together_settle_the_encounter(live):
    rc, nurse, doctor, lab = live["c_rc"], live["c_nurse"], live["c_doc1"], live["c_lab"]
    for _ in range(5):
        enc = register(rc, new_patient(rc)["id"])
        assert nurse.post(f"/encounters/{enc['id']}/vitals", VITALS).status_code == 201
        assert doctor.post(f"/encounters/{enc['id']}/start").status_code == 200
        orders = doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002", "XN003"]}).json()
        body = {"items": [{"loinc_internal_code": "GLU", "value": 5}], "submit": True}
        res = together(*[lambda o=o, b=body: lab.put(f"/orders/{o['id']}/lab-result", b) for o in orders])
        assert codes(res) == [200, 200], [r.text for r in res]
        assert doctor.get(f"/encounters/{enc['id']}").json()["status"] == "RESULTS_REVIEW"


def test_two_technicians_saving_one_result_do_not_overwrite_each_other(live):
    rc, nurse, doctor, lab = live["c_rc"], live["c_nurse"], live["c_doc1"], live["c_lab"]
    enc = register(rc, new_patient(rc)["id"])
    assert nurse.post(f"/encounters/{enc['id']}/vitals", VITALS).status_code == 201
    assert doctor.post(f"/encounters/{enc['id']}/start").status_code == 200
    [order] = doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN002"]}).json()
    res = together(*[
        lambda v=v: lab.put(f"/orders/{order['id']}/lab-result",
                            {"items": [{"loinc_internal_code": "GLU", "value": v}]})
        for v in (5, 9)
    ])
    assert codes(res) == [200, 409], [r.text for r in res]
    assert next(r for r in res if r.status_code == 409).json()["error"]["code"] == "STALE_VERSION"


def test_two_primary_diagnoses_at_once_leave_one(live):
    rc, nurse, doctor = live["c_rc"], live["c_nurse"], live["c_doc1"]
    for _ in range(5):
        enc = register(rc, new_patient(rc)["id"])
        assert nurse.post(f"/encounters/{enc['id']}/vitals", VITALS).status_code == 201
        assert doctor.post(f"/encounters/{enc['id']}/start").status_code == 200
        url = f"/encounters/{enc['id']}/diagnoses"
        res = together(*[lambda c=c, u=url: doctor.post(u, {"icd10_code": c, "type": "FINAL", "is_primary": True})
                         for c in ("J02", "J03")])
        assert codes(res) == [201, 201], [r.text for r in res]
        assert [d["is_primary"] for d in doctor.get(url).json()].count(True) == 1
