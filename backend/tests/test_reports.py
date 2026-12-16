from app.core.clock import local_today
from tests.conftest import ok
from tests.helpers import ready_for_doctor


def test_order_total_counts_every_service_not_only_the_top_ones(as_role):
    reception, nurse, doctor = as_role("RECEPTIONIST"), as_role("NURSE"), as_role("DOCTOR")
    admin = as_role("ADMIN")
    day = local_today().isoformat()
    before = ok(admin.get(f"/reports/summary?date_from={day}&date_to={day}"))
    enc = ready_for_doctor(reception, nurse, doctor)
    orders = ok(doctor.post(f"/encounters/{enc['id']}/orders", {"service_codes": ["XN001", "XN002", "HA001"]}), 201)
    ok(doctor.post(f"/orders/{orders[0]['id']}/cancel"))

    r = ok(admin.get(f"/reports/summary?date_from={day}&date_to={day}&top=1"))
    assert len(r["top_services"]) == 1
    assert r["total_orders"] - before.get("total_orders", 0) == 2  # the cancelled one does not count
    assert r["total_encounters"] - before["total_encounters"] == 1
