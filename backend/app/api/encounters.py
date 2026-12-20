"""UC06–09 encounters, UC10–13 vital signs, UC14–18 examination & diagnosis, UC65–66 disposition."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select, update

from app.api.catalog import match
from app.core.clock import local_today
from app.core.crud import Page, apply, check_version, get_or_404, paginate
from app.core.deps import DB, require
from app.core.errors import AppError, conflict
from app.core.rbac import Perm
from app.models import (
    Account,
    Department,
    Diagnosis,
    DiagnosisType,
    DispositionType,
    Encounter,
    EncounterDisposition,
    EncounterStatus,
    Examination,
    Icd10,
    Patient,
    PatientStatus,
    Prescription,
    PrescriptionStatus,
    VitalSigns,
)
from app.schemas import (
    DiagnosisIn,
    DiagnosisOut,
    DiagnosisUpdate,
    DispositionIn,
    DispositionOut,
    EncounterIn,
    EncounterOut,
    EncounterUpdate,
    ExaminationIn,
    ExaminationOut,
    VitalsIn,
    VitalsOut,
    VitalsUpdate,
)
from app.services.encounter_flow import (
    Event,
    ensure_doctor_can_edit,
    ensure_not_completed,
    has_open_orders,
    lock_encounter,
    transition,
)

router = APIRouter(prefix="/encounters", tags=["encounters"])


def _user(perm: Perm):
    return Annotated[Account, Depends(require(perm))]


def _enc(db, encounter_id: int) -> Encounter:
    return get_or_404(db, Encounter, encounter_id, "Encounter")


# ---------- encounters ----------
@router.get("", response_model=Page[EncounterOut])
def search_encounters(
    db: DB, _: _user(Perm.ENCOUNTER_READ),
    on: date | None = None, status: Annotated[list[EncounterStatus] | None, Query()] = None,
    department_id: int | None = None,
    patient_id: int | None = None, q: str | None = None, page: int = 1, size: int = 50,
):
    """UC09: by registration date (default: none = all dates), status, department, patient or name/code."""
    stmt = select(Encounter).join(Encounter.patient)
    if on:
        stmt = stmt.where(Encounter.registered_date == on)
    if status:
        stmt = stmt.where(Encounter.status.in_([s.value for s in status]))
    if department_id:
        stmt = stmt.where(Encounter.department_id == department_id)
    if patient_id:
        stmt = stmt.where(Encounter.patient_id == patient_id)
    if q:
        full = func.concat(Patient.surname, " ", Patient.forename)
        stmt = stmt.where(
            or_(Encounter.code.ilike(f"%{q}%"), match(Encounter.chief_complaint, q),
                Patient.cccd.like(f"{q}%"), match(full, q))
        )
    stmt = stmt.order_by(
        Encounter.registered_date.desc(), Encounter.is_priority.desc(), Encounter.queue_number
    )
    items, total = paginate(db, stmt, page, size)
    return Page(items=items, total=total, page=page, size=size)


@router.post("", response_model=EncounterOut, status_code=201)
def register_encounter(body: EncounterIn, db: DB, user: _user(Perm.ENCOUNTER_WRITE)):
    patient = get_or_404(db, Patient, body.patient_id, "Patient")
    # Lock the department row so two receptionists never get the same queue number.
    dept = db.scalar(select(Department).where(Department.id == body.department_id).with_for_update())
    if dept is None:
        raise AppError(404, "NOT_FOUND", "Department not found")
    if patient.status == PatientStatus.DECEASED:
        raise conflict("PATIENT_DECEASED", "The patient is deceased; no new encounter can be registered")
    open_enc = db.scalar(
        select(Encounter.id).where(
            Encounter.patient_id == patient.id, Encounter.status != EncounterStatus.COMPLETED,
            Encounter.department_id == dept.id,
        )
    )
    if open_enc:
        raise conflict("OPEN_ENCOUNTER_EXISTS", "The patient already has an open encounter in this department")
    today = local_today()
    queue = (
        db.scalar(
            select(func.max(Encounter.queue_number)).where(
                Encounter.department_id == dept.id, Encounter.registered_date == today
            )
        )
        or 0
    ) + 1
    enc = Encounter(
        code=f"KB{today:%y%m%d}-{dept.code}-{queue:03d}", patient_id=patient.id, department_id=dept.id,
        registered_date=today, queue_number=queue, status=EncounterStatus.REGISTERED,
        chief_complaint=body.chief_complaint, is_priority=body.is_priority,
        insurance_used=body.insurance_used, room=body.room, created_by=user.id,
    )
    if body.insurance_used and not (
        patient.insurance_number and patient.insurance_expiry and patient.insurance_expiry >= today
    ):
        raise conflict("INSURANCE_INVALID", "The patient has no valid health insurance")
    db.add(enc)
    db.commit()
    db.refresh(enc)
    return enc


@router.get("/{encounter_id}", response_model=EncounterOut)
def get_encounter(encounter_id: int, db: DB, _: _user(Perm.ENCOUNTER_READ)):
    return _enc(db, encounter_id)


@router.put("/{encounter_id}", response_model=EncounterOut)
def update_encounter(encounter_id: int, body: EncounterUpdate, db: DB, _: _user(Perm.ENCOUNTER_WRITE)):
    enc = _enc(db, encounter_id)
    lock_encounter(db, enc)
    ensure_not_completed(enc)
    check_version(enc, body.version)
    if body.insurance_used and not enc.insurance_used:
        p = enc.patient
        if not (p.insurance_number and p.insurance_expiry and p.insurance_expiry >= enc.registered_date):
            raise conflict("INSURANCE_INVALID", "The patient has no valid health insurance")
    apply(enc, body.model_dump(exclude={"version"}))
    db.commit()
    db.refresh(enc)
    return enc


@router.post("/{encounter_id}/start", response_model=EncounterOut)
def start_examination(encounter_id: int, db: DB, user: _user(Perm.ENCOUNTER_START)):
    enc = _enc(db, encounter_id)
    transition(enc, Event.START_EXAM)
    enc.attending_doctor_id = user.id
    db.commit()
    db.refresh(enc)
    return enc


# ---------- vital signs ----------
@router.get("/{encounter_id}/vitals", response_model=list[VitalsOut])
def search_vitals(encounter_id: int, db: DB, _: _user(Perm.VITALS_READ), on: date | None = None):
    _enc(db, encounter_id)
    stmt = select(VitalSigns).where(VitalSigns.encounter_id == encounter_id)
    if on:
        stmt = stmt.where(func.date(VitalSigns.measured_at) == on)
    return db.scalars(stmt.order_by(VitalSigns.measured_at.desc())).all()


@router.post("/{encounter_id}/vitals", response_model=VitalsOut, status_code=201)
def add_vitals(encounter_id: int, body: VitalsIn, db: DB, user: _user(Perm.VITALS_WRITE)):
    enc = _enc(db, encounter_id)
    lock_encounter(db, enc)
    ensure_not_completed(enc)
    data = body.model_dump(exclude_none=True)
    row = VitalSigns(encounter_id=enc.id, measured_by=user.id, **data)
    db.add(row)
    transition(enc, Event.VITALS_RECORDED)
    db.commit()
    db.refresh(row)
    return row


vitals_router = APIRouter(prefix="/vitals", tags=["encounters"])


@vitals_router.put("/{vitals_id}", response_model=VitalsOut)
def update_vitals(vitals_id: int, body: VitalsUpdate, db: DB, _: _user(Perm.VITALS_WRITE)):
    row = get_or_404(db, VitalSigns, vitals_id, "Vital signs")
    enc = _enc(db, row.encounter_id)
    lock_encounter(db, enc)
    db.refresh(row)
    ensure_not_completed(enc)
    check_version(row, body.version)
    # a blank SpO2 clears it; every other blank means "unchanged"
    data = {k: v for k, v in body.model_dump(exclude={"version"}).items() if v is not None or k == "spo2"}
    apply(row, data)
    db.commit()
    db.refresh(row)
    return row


# ---------- examination ----------
@router.get("/{encounter_id}/examination", response_model=ExaminationOut | None)
def get_examination(encounter_id: int, db: DB, _: _user(Perm.CLINICAL_READ)):
    return db.scalar(select(Examination).where(Examination.encounter_id == encounter_id))


@router.put("/{encounter_id}/examination", response_model=ExaminationOut)
def save_examination(encounter_id: int, body: ExaminationIn, db: DB, user: _user(Perm.CLINICAL_WRITE)):
    """UC15: record symptoms, clinical findings and treatment plan (create or update)."""
    enc = _enc(db, encounter_id)
    lock_encounter(db, enc)
    ensure_doctor_can_edit(enc, user)
    row = db.scalar(select(Examination).where(Examination.encounter_id == encounter_id))
    if row is None:
        row = Examination(encounter_id=encounter_id)
        db.add(row)
    elif body.version is None:  # the client has not seen the record it is about to overwrite
        raise conflict("STALE_VERSION", "The examination was already recorded; reload it")
    else:
        check_version(row, body.version)
    apply(row, body.model_dump(exclude={"version"}))
    row.doctor_id = user.id
    db.commit()
    db.refresh(row)
    return row


# ---------- diagnoses ----------
@router.get("/{encounter_id}/diagnoses", response_model=list[DiagnosisOut])
def search_diagnoses(encounter_id: int, db: DB, _: _user(Perm.DIAGNOSIS_READ), q: str | None = None):
    stmt = select(Diagnosis).join(Diagnosis.icd10).where(Diagnosis.encounter_id == encounter_id)
    if q:
        stmt = stmt.where(or_(Diagnosis.icd10_code.ilike(f"{q}%"), match(Icd10.name_vi, q), match(Icd10.name_en, q)))
    return db.scalars(stmt.order_by(Diagnosis.is_primary.desc(), Diagnosis.diagnosed_at)).all()


def _apply_primary(db, enc_id: int, diag: Diagnosis) -> None:
    if diag.is_primary:
        db.execute(
            update(Diagnosis)
            .where(Diagnosis.encounter_id == enc_id, Diagnosis.id != (diag.id or 0), Diagnosis.is_primary)
            .values(is_primary=False, version=Diagnosis.version + 1)
        )


@router.post("/{encounter_id}/diagnoses", response_model=DiagnosisOut, status_code=201)
def add_diagnosis(encounter_id: int, body: DiagnosisIn, db: DB, user: _user(Perm.CLINICAL_WRITE)):
    enc = _enc(db, encounter_id)
    lock_encounter(db, enc)  # keeps "exactly one primary diagnosis" true under concurrent requests
    ensure_doctor_can_edit(enc, user)
    get_or_404(db, Icd10, body.icd10_code, "ICD-10 code")
    has_primary = db.scalar(select(Diagnosis.id).where(Diagnosis.encounter_id == enc.id, Diagnosis.is_primary))
    diag = Diagnosis(encounter_id=enc.id, doctor_id=user.id, **body.model_dump())
    if not has_primary:
        diag.is_primary = True  # the first diagnosis is the primary one by default
    db.add(diag)
    db.flush()
    _apply_primary(db, enc.id, diag)
    db.commit()
    db.refresh(diag)
    return diag


diagnosis_router = APIRouter(prefix="/diagnoses", tags=["encounters"])


@diagnosis_router.put("/{diagnosis_id}", response_model=DiagnosisOut)
def update_diagnosis(diagnosis_id: int, body: DiagnosisUpdate, db: DB, user: _user(Perm.CLINICAL_WRITE)):
    diag = get_or_404(db, Diagnosis, diagnosis_id, "Diagnosis")
    enc = _enc(db, diag.encounter_id)
    lock_encounter(db, enc)
    db.refresh(diag)
    ensure_doctor_can_edit(enc, user)
    get_or_404(db, Icd10, body.icd10_code, "ICD-10 code")
    check_version(diag, body.version)
    apply(diag, body.model_dump(exclude={"version"}))
    diag.doctor_id = user.id
    _apply_primary(db, diag.encounter_id, diag)
    db.commit()
    db.refresh(diag)
    return diag


# ---------- disposition ----------
@router.get("/{encounter_id}/dispositions", response_model=list[DispositionOut])
def list_dispositions(encounter_id: int, db: DB, _: _user(Perm.DISPOSITION_READ)):
    return db.scalars(
        select(EncounterDisposition)
        .where(EncounterDisposition.encounter_id == encounter_id)
        .order_by(EncounterDisposition.id)
    ).all()


@router.post("/{encounter_id}/dispositions", response_model=list[DispositionOut], status_code=201)
def confirm_disposition(encounter_id: int, body: DispositionIn, db: DB, user: _user(Perm.DISPOSITION_WRITE)):
    """UC66: choose one or more dispositions and confirm; confirmed dispositions are immutable."""
    enc = _enc(db, encounter_id)
    lock_encounter(db, enc)
    if enc.status == EncounterStatus.COMPLETED:
        raise conflict("ALREADY_COMPLETED", "The encounter already has a confirmed disposition")
    ensure_doctor_can_edit(enc, user)
    if has_open_orders(db, enc.id):
        raise conflict("OPEN_ORDERS", "Some paraclinical orders are not completed or cancelled")
    final_primary = db.scalar(
        select(Diagnosis.id).where(
            Diagnosis.encounter_id == enc.id, Diagnosis.is_primary, Diagnosis.type == DiagnosisType.FINAL
        )
    )
    if not final_primary:
        raise conflict("FINAL_DIAGNOSIS_REQUIRED", "A final primary ICD-10 diagnosis is required")
    types = {i.type for i in body.items}
    if DispositionType.DISCHARGED_WITH_RX in types and not db.scalar(
        select(Prescription.id).where(
            Prescription.encounter_id == enc.id, Prescription.status == PrescriptionStatus.ORDERED
        )
    ):
        raise conflict("PRESCRIPTION_REQUIRED", "Issue a prescription before discharging with prescription")
    for item in body.items:
        if item.target_department_id:
            get_or_404(db, Department, item.target_department_id, "Department")
    rows = [EncounterDisposition(encounter_id=enc.id, doctor_id=user.id, **i.model_dump()) for i in body.items]
    db.add_all(rows)
    transition(enc, Event.DISPOSITION_CONFIRMED)
    if DispositionType.DEATH in types:  # state diagram of the patient: Alive -> Deceased
        enc.patient.status = PatientStatus.DECEASED
    db.commit()
    for r in rows:
        db.refresh(r)
    return rows
