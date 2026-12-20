"""UC02–05 patients, UC20–23 medical history, patient EMR overview, UC59–63 patient statistics."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, or_, select

from app.api.catalog import match
from app.core.crud import Page, apply, check_version, get_or_404, paginate
from app.core.deps import DB, require
from app.core.errors import conflict
from app.core.rbac import Perm, has_perm
from app.models import (
    Account,
    ActiveIngredient,
    Diagnosis,
    Encounter,
    EncounterDisposition,
    Examination,
    Icd10,
    MedicalHistory,
    ParaclinicalOrder,
    Patient,
    Prescription,
    PrescriptionItem,
    PrescriptionStatus,
    VitalSigns,
)
from app.schemas import (
    DiagnosisOut,
    DispositionOut,
    EncounterOut,
    ExaminationOut,
    HistoryIn,
    HistoryOut,
    HistoryUpdate,
    PatientIn,
    PatientOut,
    PatientUpdate,
    PrescriptionOut,
    VitalsOut,
)

router = APIRouter(prefix="/patients", tags=["patients"])


def _user(perm: Perm):
    return Annotated[Account, Depends(require(perm))]


def _ensure_cccd_free(db, cccd: str, exclude_id: int | None = None) -> None:
    stmt = select(Patient.id).where(Patient.cccd == cccd)
    if exclude_id:
        stmt = stmt.where(Patient.id != exclude_id)
    if db.scalar(stmt):
        raise conflict("CCCD_EXISTS", "A patient with this citizen ID already exists")


@router.get("", response_model=Page[PatientOut])
def search_patients(db: DB, _: _user(Perm.PATIENT_READ), q: str | None = None, page: int = 1, size: int = 20):
    stmt = select(Patient).order_by(Patient.id.desc())
    if q:
        q = q.strip()
        full = func.concat(Patient.surname, " ", Patient.forename)
        stmt = stmt.where(or_(Patient.cccd.like(f"{q}%"), Patient.pid.ilike(f"{q}%"), match(full, q)))
    items, total = paginate(db, stmt, page, size)
    return Page(items=items, total=total, page=page, size=size)


@router.post("", response_model=PatientOut, status_code=201)
def add_patient(body: PatientIn, db: DB, user: _user(Perm.PATIENT_WRITE)):
    _ensure_cccd_free(db, body.cccd)
    patient = Patient(**body.model_dump(), created_by=user.id)
    db.add(patient)
    db.commit()
    db.refresh(patient)
    return patient


@router.get("/{patient_id}", response_model=PatientOut)
def get_patient(patient_id: int, db: DB, _: _user(Perm.PATIENT_READ)):
    return get_or_404(db, Patient, patient_id, "Patient")


@router.put("/{patient_id}", response_model=PatientOut)
def update_patient(patient_id: int, body: PatientUpdate, db: DB, _: _user(Perm.PATIENT_WRITE)):
    patient = get_or_404(db, Patient, patient_id, "Patient")
    check_version(patient, body.version)
    _ensure_cccd_free(db, body.cccd, exclude_id=patient.id)
    apply(patient, body.model_dump(exclude={"version"}))
    db.commit()
    db.refresh(patient)
    return patient


# ---------- medical history (patient-level) ----------
def _check_codes(db, body: HistoryIn) -> None:
    if body.icd10_code:
        get_or_404(db, Icd10, body.icd10_code, "ICD-10 code")
    if body.ingredient_code:
        get_or_404(db, ActiveIngredient, body.ingredient_code, "Active ingredient")


@router.get("/{patient_id}/history", response_model=list[HistoryOut])
def search_history(
    patient_id: int, db: DB, _: _user(Perm.HISTORY_READ),
    occurred_on: date | None = None, category: str | None = None, q: str | None = None,
):
    get_or_404(db, Patient, patient_id, "Patient")
    stmt = select(MedicalHistory).where(MedicalHistory.patient_id == patient_id)
    if occurred_on:
        stmt = stmt.where(MedicalHistory.occurred_on == occurred_on)
    if category:
        stmt = stmt.where(MedicalHistory.category == category)
    if q:
        stmt = stmt.where(match(MedicalHistory.name, q))
    return db.scalars(stmt.order_by(MedicalHistory.occurred_on.desc().nulls_last(), MedicalHistory.id)).all()


@router.post("/{patient_id}/history", response_model=HistoryOut, status_code=201)
def add_history(patient_id: int, body: HistoryIn, db: DB, user: _user(Perm.HISTORY_WRITE)):
    get_or_404(db, Patient, patient_id, "Patient")
    _check_codes(db, body)
    row = MedicalHistory(patient_id=patient_id, recorded_by=user.id, **body.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


history_router = APIRouter(prefix="/history", tags=["patients"])


@history_router.put("/{history_id}", response_model=HistoryOut)
def update_history(history_id: int, body: HistoryUpdate, db: DB, _: _user(Perm.HISTORY_WRITE)):
    row = get_or_404(db, MedicalHistory, history_id, "Medical history")
    check_version(row, body.version)
    _check_codes(db, body)
    apply(row, body.model_dump(exclude={"version"}))
    db.commit()
    db.refresh(row)
    return row


# ---------- EMR overview ----------
@router.get("/{patient_id}/record")
def patient_record(patient_id: int, db: DB, user: _user(Perm.CLINICAL_READ)):
    """Everything about one patient in one response (SPEC 1.3: comprehensive view).
    Sections the role may not read elsewhere come back empty."""
    patient = get_or_404(db, Patient, patient_id, "Patient")
    encounters = db.scalars(
        select(Encounter).where(Encounter.patient_id == patient_id).order_by(Encounter.registered_at.desc())
    ).all()
    enc_ids = [e.id for e in encounters]

    def by_enc(model, order, perm: Perm | None = None):
        if perm and not has_perm(user.role, perm):
            return {}
        rows = db.scalars(select(model).where(model.encounter_id.in_(enc_ids)).order_by(order)).unique().all()
        out: dict[int, list] = {}
        for r in rows:
            out.setdefault(r.encounter_id, []).append(r)
        return out

    vitals = by_enc(VitalSigns, VitalSigns.measured_at)
    exams = by_enc(Examination, Examination.id)
    diags = by_enc(Diagnosis, Diagnosis.diagnosed_at, Perm.DIAGNOSIS_READ)
    rxs = by_enc(Prescription, Prescription.prescribed_at, Perm.RX_READ)
    orders = by_enc(ParaclinicalOrder, ParaclinicalOrder.ordered_at, Perm.ORDER_READ)
    disps = by_enc(EncounterDisposition, EncounterDisposition.id, Perm.DISPOSITION_READ)
    history = db.scalars(
        select(MedicalHistory)
        .where(MedicalHistory.patient_id == patient_id)
        .order_by(MedicalHistory.occurred_on.desc().nulls_last(), MedicalHistory.id)
    ).all()
    return {
        "patient": PatientOut.model_validate(patient),
        "history": [HistoryOut.model_validate(h) for h in history],
        "encounters": [
            {
                "encounter": EncounterOut.model_validate(e),
                "vitals": [VitalsOut.model_validate(v) for v in vitals.get(e.id, [])],
                "examination": (
                    ExaminationOut.model_validate(exams[e.id][0]) if exams.get(e.id) else None
                ),
                "diagnoses": [DiagnosisOut.model_validate(d) for d in diags.get(e.id, [])],
                "prescriptions": [PrescriptionOut.model_validate(p) for p in rxs.get(e.id, [])],
                "orders": [
                    {"id": o.id, "service": o.service.name, "type": o.type, "status": o.status,
                     "ordered_at": o.ordered_at}
                    for o in orders.get(e.id, [])
                ],
                "dispositions": [DispositionOut.model_validate(d) for d in disps.get(e.id, [])],
            }
            for e in encounters
        ],
    }


@router.get("/{patient_id}/prescriptions", response_model=list[PrescriptionOut])
def medication_history(
    patient_id: int, db: DB, _: _user(Perm.RX_READ),
    date_from: date | None = None, date_to: date | None = None, q: str | None = None,
):
    """Search a patient's previous prescriptions (SPEC 2.2.1 search functions)."""
    stmt = (
        select(Prescription)
        .join(Encounter, Encounter.id == Prescription.encounter_id)
        .where(Encounter.patient_id == patient_id)
        .order_by(Prescription.prescribed_at.desc())
    )
    if date_from:
        stmt = stmt.where(func.date(Prescription.prescribed_at) >= date_from)
    if date_to:
        stmt = stmt.where(func.date(Prescription.prescribed_at) <= date_to)
    if q:
        from app.models import Drug

        stmt = stmt.where(
            Prescription.items.any(PrescriptionItem.drug.has(match(Drug.name, q)))
        )
    return db.scalars(stmt).unique().all()


# ---------- statistics (UC59–UC63) ----------
@router.get("/{patient_id}/statistics")
def patient_statistics(patient_id: int, db: DB, _: _user(Perm.PATIENT_STATS_READ)):
    get_or_404(db, Patient, patient_id, "Patient")
    enc_ids = select(Encounter.id).where(Encounter.patient_id == patient_id)
    count = lambda model, *where: db.scalar(  # noqa: E731
        select(func.count()).select_from(model).where(model.encounter_id.in_(enc_ids), *where)
    )
    vitals = db.scalars(
        select(VitalSigns).where(VitalSigns.encounter_id.in_(enc_ids)).order_by(VitalSigns.measured_at)
    ).all()
    return {
        "total_encounters": db.scalar(select(func.count()).where(Encounter.patient_id == patient_id)),
        "total_orders": count(ParaclinicalOrder),
        "total_prescriptions": count(Prescription, Prescription.status == PrescriptionStatus.ORDERED),
        "vitals": [VitalsOut.model_validate(v) for v in vitals],
    }
