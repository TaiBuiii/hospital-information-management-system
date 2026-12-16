"""The single place where encounter status changes (docs/TASKS.md, Q3) and the record lock (Q6)."""

from datetime import UTC, datetime
from enum import StrEnum

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, conflict, forbidden
from app.models import OPEN_ORDER_STATUSES, Account, Encounter, ParaclinicalOrder
from app.models import EncounterStatus as S


class Event(StrEnum):
    VITALS_RECORDED = "VITALS_RECORDED"
    START_EXAM = "START_EXAM"
    ORDER_PLACED = "ORDER_PLACED"
    ORDERS_SETTLED = "ORDERS_SETTLED"
    DISPOSITION_CONFIRMED = "DISPOSITION_CONFIRMED"


TRANSITIONS: dict[Event, dict[S, S]] = {
    Event.VITALS_RECORDED: {S.REGISTERED: S.WAITING_EXAM},
    Event.START_EXAM: {S.WAITING_EXAM: S.IN_PROGRESS},
    Event.ORDER_PLACED: {
        S.IN_PROGRESS: S.WAITING_RESULTS,
        S.RESULTS_REVIEW: S.WAITING_RESULTS,
        S.WAITING_RESULTS: S.WAITING_RESULTS,
    },
    Event.ORDERS_SETTLED: {S.WAITING_RESULTS: S.RESULTS_REVIEW},
    Event.DISPOSITION_CONFIRMED: {S.IN_PROGRESS: S.COMPLETED, S.RESULTS_REVIEW: S.COMPLETED},
}

# Events that are a no-op (not an error) when the encounter is past the source state.
_SOFT = {Event.VITALS_RECORDED, Event.ORDERS_SETTLED}

DOCTOR_ACTIVE = {S.IN_PROGRESS, S.WAITING_RESULTS, S.RESULTS_REVIEW}


def lock_encounter(db: Session, enc: Encounter) -> None:
    """Serialize writers of one encounter (orders, results, diagnoses, disposition) until commit.

    Take this lock before changing any row of the encounter; then re-read what you checked."""
    db.execute(select(Encounter.id).where(Encounter.id == enc.id).with_for_update())
    db.refresh(enc)


def transition(enc: Encounter, event: Event) -> None:
    target = TRANSITIONS[event].get(S(enc.status))
    if target is None:
        if event in _SOFT:
            return
        raise conflict("INVALID_TRANSITION", f"Cannot apply {event} to encounter in status {enc.status}")
    if target != enc.status:
        enc.status = target
        enc.version += 1
        if target == S.COMPLETED:
            enc.completed_at = datetime.now(UTC)


def has_open_orders(db: Session, encounter_id: int) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    ParaclinicalOrder.encounter_id == encounter_id,
                    ParaclinicalOrder.status.in_([s.value for s in OPEN_ORDER_STATUSES]),
                )
            )
        )
    )


def settle_orders_if_done(db: Session, enc: Encounter) -> None:
    db.flush()
    if not has_open_orders(db, enc.id):
        transition(enc, Event.ORDERS_SETTLED)


def ensure_doctor_can_edit(enc: Encounter, user: Account) -> None:
    """Clinical writes by a doctor: exam must be started; completed records only by the attending doctor."""
    if enc.status == S.COMPLETED:
        if enc.attending_doctor_id != user.id:
            raise forbidden("RECORD_LOCKED", "Completed records can only be corrected by the attending doctor")
        return
    if enc.status not in DOCTOR_ACTIVE:
        raise AppError(409, "EXAM_NOT_STARTED", "Start the examination first")


def ensure_not_completed(enc: Encounter) -> None:
    if enc.status == S.COMPLETED:
        raise forbidden("RECORD_LOCKED", "The encounter is completed")
