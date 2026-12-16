"""UC24–29 prescriptions."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select

from app.api.catalog import match
from app.core.crud import check_version, get_or_404
from app.core.deps import DB, require
from app.core.errors import AppError
from app.core.rbac import Perm
from app.models import Account, Diagnosis, Drug, Encounter, Prescription, PrescriptionItem
from app.schemas import PrescriptionIn, PrescriptionOut, PrescriptionUpdate
from app.services.encounter_flow import ensure_doctor_can_edit, lock_encounter

router = APIRouter(tags=["prescriptions"])


def _user(perm: Perm):
    return Annotated[Account, Depends(require(perm))]


def _items(db, body: PrescriptionIn) -> list[PrescriptionItem]:
    items = []
    for it in body.items:
        drug = get_or_404(db, Drug, it.drug_code, f"Drug {it.drug_code}")
        items.append(PrescriptionItem(strength=drug.strength, **it.model_dump()))
    return items


def _check_diagnosis(db, enc_id: int, diagnosis_id: int) -> None:
    diag = db.get(Diagnosis, diagnosis_id)
    if diag is None or diag.encounter_id != enc_id:
        raise AppError(422, "DIAGNOSIS_NOT_IN_ENCOUNTER", "Choose a diagnosis of this encounter as the indication")


@router.get("/encounters/{encounter_id}/prescriptions", response_model=list[PrescriptionOut])
def search_prescriptions(
    encounter_id: int, db: DB, _: _user(Perm.RX_READ), on: date | None = None, q: str | None = None
):
    stmt = select(Prescription).where(Prescription.encounter_id == encounter_id)
    if on:
        stmt = stmt.where(func.date(Prescription.prescribed_at) == on)
    if q:
        stmt = stmt.where(Prescription.items.any(PrescriptionItem.drug.has(match(Drug.name, q))))
    return db.scalars(stmt.order_by(Prescription.prescribed_at.desc())).unique().all()


@router.post("/encounters/{encounter_id}/prescriptions", response_model=PrescriptionOut, status_code=201)
def add_prescription(encounter_id: int, body: PrescriptionIn, db: DB, user: _user(Perm.RX_WRITE)):
    enc = get_or_404(db, Encounter, encounter_id, "Encounter")
    lock_encounter(db, enc)
    ensure_doctor_can_edit(enc, user)
    _check_diagnosis(db, enc.id, body.diagnosis_id)
    rx = Prescription(encounter_id=enc.id, doctor_id=user.id, diagnosis_id=body.diagnosis_id, note=body.note)
    rx.items = _items(db, body)
    db.add(rx)
    db.commit()
    db.refresh(rx)
    return rx


@router.put("/prescriptions/{prescription_id}", response_model=PrescriptionOut)
def update_prescription(prescription_id: int, body: PrescriptionUpdate, db: DB, user: _user(Perm.RX_WRITE)):
    rx = get_or_404(db, Prescription, prescription_id, "Prescription")
    enc = get_or_404(db, Encounter, rx.encounter_id)
    lock_encounter(db, enc)
    db.refresh(rx)
    ensure_doctor_can_edit(enc, user)
    _check_diagnosis(db, rx.encounter_id, body.diagnosis_id)
    check_version(rx, body.version)
    rx.diagnosis_id, rx.note = body.diagnosis_id, body.note
    rx.items = _items(db, body)
    db.commit()
    db.refresh(rx)
    return rx
