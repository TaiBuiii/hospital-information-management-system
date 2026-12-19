"""All ORM models. Data model reference: docs/TASKS.md ("Mô hình dữ liệu")."""

from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Computed,
    Date,
    DateTime,
    FetchedValue,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    Sequence,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.clock import local_today
from app.core.db import Audited, Base, TimestampMixin, VersionMixin


# ---------- enums ----------
class AccountStatus(StrEnum):
    ACTIVE = "ACTIVE"
    LOCKED = "LOCKED"


class ParaclinicalType(StrEnum):
    LAB = "LAB"
    IMAGING = "IMAGING"


class Gender(StrEnum):
    MALE = "MALE"
    FEMALE = "FEMALE"
    OTHER = "OTHER"


class EncounterStatus(StrEnum):
    REGISTERED = "REGISTERED"
    WAITING_EXAM = "WAITING_EXAM"
    IN_PROGRESS = "IN_PROGRESS"
    WAITING_RESULTS = "WAITING_RESULTS"
    RESULTS_REVIEW = "RESULTS_REVIEW"
    COMPLETED = "COMPLETED"


class DiagnosisType(StrEnum):
    PROVISIONAL = "PROVISIONAL"
    FINAL = "FINAL"


class HistoryCategory(StrEnum):
    PERSONAL = "PERSONAL"
    ALLERGY = "ALLERGY"
    HABIT = "HABIT"
    FAMILY = "FAMILY"


class HistoryStatus(StrEnum):
    ACTIVE = "ACTIVE"
    RESOLVED = "RESOLVED"


class PrescriptionStatus(StrEnum):
    ORDERED = "ORDERED"
    CANCELLED = "CANCELLED"


class PatientStatus(StrEnum):
    ALIVE = "ALIVE"
    DECEASED = "DECEASED"


class OrderStatus(StrEnum):
    ORDERED = "ORDERED"
    RECEIVED = "RECEIVED"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


OPEN_ORDER_STATUSES = (OrderStatus.ORDERED, OrderStatus.RECEIVED, OrderStatus.IN_PROGRESS)


class DispositionType(StrEnum):
    DISCHARGED_WITH_RX = "DISCHARGED_WITH_RX"
    FOLLOW_UP = "FOLLOW_UP"
    TRANSFER = "TRANSFER"
    ADMISSION = "ADMISSION"
    DEATH = "DEATH"


def _fk(target: str, nullable: bool = False, **kw) -> Mapped:
    return mapped_column(ForeignKey(target), nullable=nullable, index=True, **kw)


# ---------- catalogs ----------
class Department(Base):
    __tablename__ = "department"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(20), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)


class Icd10(Base):
    __tablename__ = "icd10"
    code: Mapped[str] = mapped_column(String(10), primary_key=True)
    name_vi: Mapped[str] = mapped_column(String(300))
    name_en: Mapped[str] = mapped_column(String(300))
    category: Mapped[str | None] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)


class ActiveIngredient(Base):
    __tablename__ = "active_ingredient"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))


drug_ingredient = Table(
    "drug_ingredient",
    Base.metadata,
    Column("drug_code", ForeignKey("drug.code", ondelete="CASCADE"), primary_key=True),
    Column("ingredient_code", ForeignKey("active_ingredient.code"), primary_key=True),
)


class Drug(Base):
    __tablename__ = "drug"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    strength: Mapped[str] = mapped_column(String(100))
    form: Mapped[str] = mapped_column(String(100))
    unit: Mapped[str] = mapped_column(String(30))
    ingredients: Mapped[list[ActiveIngredient]] = relationship(secondary=drug_ingredient, lazy="selectin")


class Loinc(Base):
    __tablename__ = "loinc"
    internal_code: Mapped[str] = mapped_column(String(20), primary_key=True)
    loinc_code: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(200))
    specimen: Mapped[str] = mapped_column(String(100))
    unit: Mapped[str | None] = mapped_column(String(30))
    ref_low: Mapped[float | None] = mapped_column(Float)
    ref_high: Mapped[float | None] = mapped_column(Float)


service_loinc = Table(
    "service_loinc",
    Base.metadata,
    Column("service_code", ForeignKey("medical_service.code", ondelete="CASCADE"), primary_key=True),
    Column("loinc_internal_code", ForeignKey("loinc.internal_code"), primary_key=True),
)


class MedicalService(Base):
    __tablename__ = "medical_service"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(10))  # ParaclinicalType
    description: Mapped[str | None] = mapped_column(Text)
    loincs: Mapped[list[Loinc]] = relationship(secondary=service_loinc, lazy="selectin")


# ---------- accounts / audit ----------
class Account(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "account"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(50), unique=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    full_name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))
    paraclinical_type: Mapped[str | None] = mapped_column(String(10))
    department_id: Mapped[int | None] = _fk("department.id", nullable=True)
    status: Mapped[str] = mapped_column(String(10), default=AccountStatus.ACTIVE)
    department: Mapped[Department | None] = relationship(lazy="joined")
    __table_args__ = (
        CheckConstraint("role <> 'PARACLINICAL' OR paraclinical_type IS NOT NULL", name="ck_account_para_type"),
    )


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    entity: Mapped[str] = mapped_column(String(50), index=True)
    entity_id: Mapped[str] = mapped_column(String(50), index=True)
    action: Mapped[str] = mapped_column(String(10))
    actor_id: Mapped[int | None] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    changes: Mapped[dict] = mapped_column(JSONB, default=dict)


# ---------- patient management ----------
pid_seq = Sequence("patient_pid_seq", metadata=Base.metadata)


class Patient(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "patient"
    id: Mapped[int] = mapped_column(primary_key=True)
    pid: Mapped[str] = mapped_column(
        String(20), unique=True, server_default=text("'BN' || lpad(nextval('patient_pid_seq')::text, 8, '0')")
    )
    cccd: Mapped[str] = mapped_column(String(12), unique=True)
    surname: Mapped[str] = mapped_column(String(100))
    forename: Mapped[str] = mapped_column(String(100))
    dob: Mapped[date] = mapped_column(Date)
    gender: Mapped[str] = mapped_column(String(10))
    address: Mapped[str | None] = mapped_column(String(300))
    phone: Mapped[str | None] = mapped_column(String(20))
    insurance_number: Mapped[str | None] = mapped_column(String(20))
    insurance_expiry: Mapped[date | None] = mapped_column(Date)
    private_insurance: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(10), default=PatientStatus.ALIVE, server_default="ALIVE")
    created_by: Mapped[int | None] = mapped_column(Integer)
    __table_args__ = (
        CheckConstraint("cccd ~ '^[0-9]{12}$'", name="ck_patient_cccd"),
        CheckConstraint("status IN ('ALIVE', 'DECEASED')", name="ck_patient_status"),
    )

    @property
    def full_name(self) -> str:
        return f"{self.surname} {self.forename}"

    @property
    def age(self) -> int:
        today = local_today()
        return today.year - self.dob.year - ((today.month, today.day) < (self.dob.month, self.dob.day))


class Encounter(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "encounter"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(30), unique=True)
    patient_id: Mapped[int] = _fk("patient.id")
    department_id: Mapped[int] = _fk("department.id")
    attending_doctor_id: Mapped[int | None] = _fk("account.id", nullable=True)
    room: Mapped[str | None] = mapped_column(String(50))
    registered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    registered_date: Mapped[date] = mapped_column(Date, index=True)
    queue_number: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default=EncounterStatus.REGISTERED, index=True)
    chief_complaint: Mapped[str] = mapped_column(Text)
    is_priority: Mapped[bool] = mapped_column(Boolean, default=False)
    insurance_used: Mapped[bool] = mapped_column(Boolean, default=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[int | None] = mapped_column(Integer)

    patient: Mapped[Patient] = relationship(lazy="joined")
    department: Mapped[Department] = relationship(lazy="joined")
    attending_doctor: Mapped[Account | None] = relationship(lazy="joined")
    __table_args__ = (
        UniqueConstraint("department_id", "registered_date", "queue_number", name="uq_encounter_queue"),
    )


# ---------- clinical ----------
class VitalSigns(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "vital_signs"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = _fk("encounter.id")
    measured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    pulse: Mapped[int] = mapped_column(Integer)
    systolic_bp: Mapped[int] = mapped_column(Integer)
    diastolic_bp: Mapped[int] = mapped_column(Integer)
    temperature: Mapped[float] = mapped_column(Float)
    respiratory_rate: Mapped[int] = mapped_column(Integer)
    height_cm: Mapped[float] = mapped_column(Float)
    weight_kg: Mapped[float] = mapped_column(Float)
    spo2: Mapped[int | None] = mapped_column(Integer)
    bmi: Mapped[float] = mapped_column(
        Float,
        Computed(
            "round((weight_kg / ((height_cm / 100.0) * (height_cm / 100.0)))::numeric, 1)::double precision",
            persisted=True,
        ),
    )
    measured_by: Mapped[int | None] = mapped_column(Integer)
    __table_args__ = (
        CheckConstraint("pulse BETWEEN 20 AND 250", name="ck_vitals_pulse"),
        CheckConstraint("systolic_bp BETWEEN 50 AND 300", name="ck_vitals_sys"),
        CheckConstraint("diastolic_bp BETWEEN 20 AND 200 AND diastolic_bp < systolic_bp", name="ck_vitals_dia"),
        CheckConstraint("temperature BETWEEN 30 AND 45", name="ck_vitals_temp"),
        CheckConstraint("respiratory_rate BETWEEN 5 AND 80", name="ck_vitals_rr"),
        CheckConstraint("height_cm BETWEEN 30 AND 250", name="ck_vitals_height"),
        CheckConstraint("weight_kg BETWEEN 1 AND 400", name="ck_vitals_weight"),
        CheckConstraint("spo2 BETWEEN 50 AND 100", name="ck_vitals_spo2"),
    )


class Examination(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "examination"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = mapped_column(ForeignKey("encounter.id"), unique=True)
    symptoms: Mapped[str | None] = mapped_column(Text)
    findings: Mapped[str | None] = mapped_column(Text)
    treatment_plan: Mapped[str | None] = mapped_column(Text)
    doctor_id: Mapped[int | None] = mapped_column(Integer)


class Diagnosis(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "diagnosis"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = _fk("encounter.id")
    icd10_code: Mapped[str] = _fk("icd10.code")
    type: Mapped[str] = mapped_column(String(15))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str | None] = mapped_column(Text)
    diagnosed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    doctor_id: Mapped[int | None] = mapped_column(Integer)
    icd10: Mapped[Icd10] = relationship(lazy="joined")


class MedicalHistory(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "medical_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = _fk("patient.id")
    category: Mapped[str] = mapped_column(String(10))
    name: Mapped[str] = mapped_column(String(300))
    icd10_code: Mapped[str | None] = _fk("icd10.code", nullable=True)
    ingredient_code: Mapped[str | None] = _fk("active_ingredient.code", nullable=True)
    status: Mapped[str] = mapped_column(String(10), default=HistoryStatus.ACTIVE)
    occurred_on: Mapped[date | None] = mapped_column(Date, index=True)
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[int | None] = mapped_column(Integer)
    icd10: Mapped[Icd10 | None] = relationship(lazy="joined")
    ingredient: Mapped[ActiveIngredient | None] = relationship(lazy="joined")
    __table_args__ = (
        CheckConstraint(
            "(category = 'HABIT' AND icd10_code IS NULL AND ingredient_code IS NULL)"
            " OR (category = 'ALLERGY' AND (icd10_code IS NOT NULL OR ingredient_code IS NOT NULL))"
            " OR (category IN ('PERSONAL', 'FAMILY') AND icd10_code IS NOT NULL AND ingredient_code IS NULL)",
            name="ck_history_codes",
        ),
    )


class Prescription(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "prescription"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = _fk("encounter.id")
    doctor_id: Mapped[int] = _fk("account.id")
    prescribed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    status: Mapped[str] = mapped_column(String(10), default=PrescriptionStatus.ORDERED)
    note: Mapped[str | None] = mapped_column(Text)
    items: Mapped[list["PrescriptionItem"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", order_by="PrescriptionItem.id"
    )
    doctor: Mapped[Account] = relationship(lazy="joined")


class PrescriptionItem(Audited, Base):
    __tablename__ = "prescription_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    prescription_id: Mapped[int] = _fk("prescription.id")
    drug_code: Mapped[str] = _fk("drug.code")
    strength: Mapped[str] = mapped_column(String(100))
    dosage: Mapped[str] = mapped_column(String(100))
    route: Mapped[str | None] = mapped_column(String(50))
    frequency: Mapped[str | None] = mapped_column(String(100))
    duration_days: Mapped[int | None] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)
    instructions: Mapped[str | None] = mapped_column(Text)
    drug: Mapped[Drug] = relationship(lazy="joined")
    __table_args__ = (
        CheckConstraint("duration_days > 0 AND quantity > 0", name="ck_rx_item_positive"),
    )


# ---------- paraclinical ----------
class ParaclinicalOrder(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "paraclinical_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = _fk("encounter.id")
    service_code: Mapped[str] = _fk("medical_service.code")
    type: Mapped[str] = mapped_column(String(10), index=True)
    ordering_doctor_id: Mapped[int] = _fk("account.id")
    ordered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    status: Mapped[str] = mapped_column(String(15), default=OrderStatus.ORDERED, index=True)
    clinical_note: Mapped[str | None] = mapped_column(Text)
    received_by: Mapped[int | None] = mapped_column(Integer)
    service: Mapped[MedicalService] = relationship(lazy="joined")
    encounter: Mapped[Encounter] = relationship(lazy="joined")
    ordering_doctor: Mapped[Account] = relationship(lazy="joined", foreign_keys=[ordering_doctor_id])


class LabResult(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "lab_result"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("paraclinical_order.id"), unique=True)
    conclusion: Mapped[str | None] = mapped_column(Text)
    performed_by: Mapped[int | None] = mapped_column(Integer)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    items: Mapped[list["LabResultItem"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", order_by="LabResultItem.id"
    )


class LabResultItem(Audited, Base):
    __tablename__ = "lab_result_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    lab_result_id: Mapped[int] = _fk("lab_result.id")
    loinc_internal_code: Mapped[str] = _fk("loinc.internal_code")
    value: Mapped[float] = mapped_column(Float)
    unit: Mapped[str | None] = mapped_column(String(30))
    ref_low: Mapped[float | None] = mapped_column(Float)
    ref_high: Mapped[float | None] = mapped_column(Float)
    flag: Mapped[str | None] = mapped_column(String(1), server_default=FetchedValue())  # trigger trg_lab_flag
    loinc: Mapped[Loinc] = relationship(lazy="joined")


class ImagingResult(Audited, TimestampMixin, VersionMixin, Base):
    __tablename__ = "imaging_result"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("paraclinical_order.id"), unique=True)
    conclusion: Mapped[str | None] = mapped_column(Text)
    performed_by: Mapped[int | None] = mapped_column(Integer)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    images: Mapped[list["ImagingResultImage"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", order_by="ImagingResultImage.id"
    )


class ImagingResultImage(Audited, Base):
    __tablename__ = "imaging_result_image"
    id: Mapped[int] = mapped_column(primary_key=True)
    imaging_result_id: Mapped[int] = _fk("imaging_result.id")
    file_path: Mapped[str] = mapped_column(String(300))
    original_name: Mapped[str] = mapped_column(String(300))
    mime: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    # set instead of a file on disk when FILE_STORAGE=db; deferred so lists never load the bytes
    content: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- disposition ----------
class EncounterDisposition(Audited, Base):
    __tablename__ = "encounter_disposition"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = _fk("encounter.id")
    type: Mapped[str] = mapped_column(String(25))
    follow_up_date: Mapped[date | None] = mapped_column(Date)
    target_department_id: Mapped[int | None] = mapped_column(ForeignKey("department.id"))
    note: Mapped[str | None] = mapped_column(Text)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("account.id"))
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    target_department: Mapped[Department | None] = relationship(lazy="joined")
    __table_args__ = (UniqueConstraint("encounter_id", "type", name="uq_disposition_type"),)
