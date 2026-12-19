"""Paraclinical order lifecycle (state diagram of the report):

    Ordered --receive--> Received --save draft--> In progress --submit--> Completed
    Ordered --update--> Ordered          Received --submit without draft--> Completed
    Ordered / Received --cancel--> Cancelled        (Completed and Cancelled are final)
"""

from types import SimpleNamespace

import pytest

from tests.conftest import err, ok
from tests.helpers import ready_for_doctor

GLU = {"items": [{"loinc_internal_code": "GLU", "value": 5}]}


@pytest.fixture
def w(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    enc = ready_for_doctor(reception, nurse, doctor)
    return SimpleNamespace(doctor=doctor, lab=as_role("PARACLINICAL", paraclinical_type="LAB"), enc=enc)


def new_order(w, code="XN002") -> dict:
    [order] = ok(w.doctor.post(f"/encounters/{w.enc['id']}/orders", {"service_codes": [code]}), 201)
    assert order["status"] == "ORDERED"
    return order


def status(w, order: dict) -> str:
    rows = ok(w.doctor.get(f"/encounters/{w.enc['id']}/orders"))
    return next(o["status"] for o in rows if o["id"] == order["id"])


def expect_refused(w, order: dict, *, update=True, receive=True, cancel=True) -> None:
    """The transitions an order in this state must refuse, each with its own error code."""
    oid = order["id"]
    version = next(o["version"] for o in ok(w.doctor.get(f"/encounters/{w.enc['id']}/orders")) if o["id"] == oid)
    if update:
        err(w.doctor.put(f"/orders/{oid}", {"service_code": "XN003", "version": version}), 409, "ORDER_NOT_EDITABLE")
    if receive:
        err(w.lab.post(f"/orders/{oid}/receive"), 409, "ORDER_NOT_RECEIVABLE")
    if cancel:
        err(w.doctor.post(f"/orders/{oid}/cancel"), 409, "ORDER_NOT_CANCELLABLE")


def test_ordered_order_can_be_updated_in_place(w):
    order = new_order(w)
    first = ok(w.doctor.put(f"/orders/{order['id']}", {"service_code": "XN003", "version": order["version"]}))
    assert first["status"] == "ORDERED" and first["service"]["code"] == "XN003"
    second = ok(w.doctor.put(f"/orders/{order['id']}", {"service_code": "XN002", "version": first["version"]}))
    assert second["status"] == "ORDERED" and second["version"] == first["version"] + 1
    err(w.doctor.put(f"/orders/{order['id']}", {"service_code": "XN003", "version": order["version"]}),
        409, "STALE_VERSION")


def test_ordered_to_received_by_staff(w):
    order = new_order(w)
    assert ok(w.lab.post(f"/orders/{order['id']}/receive"))["status"] == "RECEIVED"
    err(w.lab.post(f"/orders/{order['id']}/receive"), 409, "ORDER_NOT_RECEIVABLE")  # only once
    expect_refused(w, order, cancel=False)  # received: no more edits, no second receive


def test_ordered_to_cancelled(w):
    order = new_order(w)
    assert ok(w.doctor.post(f"/orders/{order['id']}/cancel"))["status"] == "CANCELLED"
    assert status(w, order) == "CANCELLED"


def test_received_to_cancelled(w):
    order = new_order(w)
    ok(w.lab.post(f"/orders/{order['id']}/receive"))
    assert ok(w.doctor.post(f"/orders/{order['id']}/cancel"))["status"] == "CANCELLED"


def test_received_to_in_progress_by_saving_a_draft_then_completed(w):
    order = new_order(w)
    ok(w.lab.post(f"/orders/{order['id']}/receive"))
    url = f"/orders/{order['id']}/lab-result"
    draft = ok(w.lab.put(url, GLU))
    assert status(w, order) == "IN_PROGRESS"
    expect_refused(w, order)  # in progress: cannot be edited, received again or cancelled
    ok(w.lab.put(url, {**GLU, "submit": True, "version": draft["version"]}))
    assert status(w, order) == "COMPLETED"


def test_received_to_completed_without_a_draft(w):
    order = new_order(w)
    ok(w.lab.post(f"/orders/{order['id']}/receive"))
    ok(w.lab.put(f"/orders/{order['id']}/lab-result", {**GLU, "submit": True}))
    assert status(w, order) == "COMPLETED"


def test_completed_is_final(w):
    order = new_order(w)
    ok(w.lab.put(f"/orders/{order['id']}/lab-result", {**GLU, "submit": True}))
    assert status(w, order) == "COMPLETED"
    expect_refused(w, order)
    # the stored result can still be corrected but the status stays Completed
    url = f"/orders/{order['id']}/lab-result"
    current = ok(w.lab.get(f"/orders/{order['id']}/result"))["lab"]
    ok(w.lab.put(url, {"items": [{"loinc_internal_code": "GLU", "value": 6}], "submit": True,
                       "version": current["version"]}))
    assert status(w, order) == "COMPLETED"


def test_cancelled_is_final(w):
    order = new_order(w)
    ok(w.doctor.post(f"/orders/{order['id']}/cancel"))
    expect_refused(w, order)
    err(w.lab.put(f"/orders/{order['id']}/lab-result", GLU), 409, "ORDER_CANCELLED")
    assert status(w, order) == "CANCELLED"


def test_saving_a_result_on_an_ordered_order_receives_it_first(w):
    """Ordered -> Received -> In progress in one step: the staff member does not have to click 'receive' first."""
    order = new_order(w)
    ok(w.lab.put(f"/orders/{order['id']}/lab-result", GLU))
    assert status(w, order) == "IN_PROGRESS"
