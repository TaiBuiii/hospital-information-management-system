"""T12: every (status, event) pair of the encounter state machine."""

from types import SimpleNamespace

import pytest

from app.core.errors import AppError
from app.models import EncounterStatus as S
from app.services.encounter_flow import Event, transition

ALLOWED = {
    (S.REGISTERED, Event.VITALS_RECORDED): S.WAITING_EXAM,
    (S.WAITING_EXAM, Event.START_EXAM): S.IN_PROGRESS,
    (S.IN_PROGRESS, Event.ORDER_PLACED): S.WAITING_RESULTS,
    (S.WAITING_RESULTS, Event.ORDER_PLACED): S.WAITING_RESULTS,
    (S.RESULTS_REVIEW, Event.ORDER_PLACED): S.WAITING_RESULTS,
    (S.WAITING_RESULTS, Event.ORDERS_SETTLED): S.RESULTS_REVIEW,
    (S.IN_PROGRESS, Event.DISPOSITION_CONFIRMED): S.COMPLETED,
    (S.RESULTS_REVIEW, Event.DISPOSITION_CONFIRMED): S.COMPLETED,
}
SOFT = {Event.VITALS_RECORDED, Event.ORDERS_SETTLED}


@pytest.mark.parametrize("status", list(S))
@pytest.mark.parametrize("event", list(Event))
def test_transition(status, event):
    enc = SimpleNamespace(status=status, version=1, completed_at=None)
    target = ALLOWED.get((status, event))
    if target is None and event not in SOFT:
        with pytest.raises(AppError) as exc:
            transition(enc, event)
        assert exc.value.code == "INVALID_TRANSITION"
        assert enc.status == status
        return
    transition(enc, event)
    assert enc.status == (target or status)
    assert (enc.completed_at is not None) == (target == S.COMPLETED)
    assert enc.version == (2 if target and target != status else 1)
