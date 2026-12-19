from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.core.clock import local_today
from app.core.rbac import Role
from app.models import (
    DiagnosisType,
    DispositionType,
    Gender,
    HistoryCategory,
    HistoryStatus,
    ParaclinicalType,
)

Str = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
OptStr = Annotated[str | None, StringConstraints(strip_whitespace=True)]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Versioned(BaseModel):
    version: int


# ---------- catalogs ----------
class DepartmentOut(ORM):
    id: int
    code: str
    name: str
    description: str | None = None


class Icd10Out(ORM):
    code: str
    name_vi: str
    name_en: str
    category: str | None = None


class IngredientOut(ORM):
    code: str
    name: str


class DrugOut(ORM):
    code: str
    name: str
    strength: str
    form: str
    unit: str
    ingredients: list[IngredientOut] = []


class LoincOut(ORM):
    internal_code: str
    loinc_code: str
    name: str
    specimen: str
    unit: str | None = None
    ref_low: float | None = None
    ref_high: float | None = None


class ServiceOut(ORM):
    code: str
    name: str
    type: str
    description: str | None = None


# ---------- auth / accounts ----------
class LoginIn(BaseModel):
    username: Str
    password: Str


class AccountBrief(ORM):
    id: int
    username: str
    full_name: str
    role: str


class AccountOut(AccountBrief):
    paraclinical_type: str | None = None
    department: DepartmentOut | None = None
    status: str
    version: int
    created_at: datetime


class MeOut(AccountOut):
    permissions: list[str]


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: MeOut


class _AccountFields(BaseModel):
    username: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9_.]{3,50}$")]
    full_name: Str
    role: Role
    paraclinical_type: ParaclinicalType | None = None
    department_id: int | None = None

    @model_validator(mode="after")
    def _para(self):
        if self.role == Role.PARACLINICAL and self.paraclinical_type is None:
            raise ValueError("paraclinical_type is required for PARACLINICAL accounts")
        if self.role != Role.PARACLINICAL:
            self.paraclinical_type = None
        return self


class AccountCreate(_AccountFields):
    password: Annotated[str, StringConstraints(min_length=6, max_length=100)]


class AccountUpdate(_AccountFields, Versioned):
    password: Annotated[str | None, StringConstraints(min_length=6, max_length=100)] = None


# ---------- patients ----------
class PatientIn(BaseModel):
    cccd: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\d{12}$")]
    surname: Str
    forename: Str
    dob: date
    gender: Gender
    address: OptStr = None
    phone: Annotated[str | None, StringConstraints(strip_whitespace=True, pattern=r"^\+?\d{8,15}$")] = None
    insurance_number: OptStr = None
    insurance_expiry: date | None = None
    private_insurance: OptStr = None

    @field_validator("dob")
    @classmethod
    def _dob(cls, v: date) -> date:
        if v > local_today() or v.year < 1900:
            raise ValueError("Date of birth is out of range")
        return v

    @field_validator("phone", "address", "insurance_number", "private_insurance", mode="before")
    @classmethod
    def _blank(cls, v):
        return None if isinstance(v, str) and not v.strip() else v


class PatientUpdate(PatientIn, Versioned):
    pass


class PatientBrief(ORM):
    id: int
    pid: str
    cccd: str
    full_name: str
    dob: date
    age: int
    gender: str
    status: str


class PatientOut(PatientBrief):
    surname: str
    forename: str
    address: str | None
    phone: str | None
    insurance_number: str | None
    insurance_expiry: date | None
    private_insurance: str | None
    version: int
    created_at: datetime


# ---------- encounters ----------
class EncounterIn(BaseModel):
    patient_id: int
    department_id: int
    chief_complaint: Str
    is_priority: bool = False
    insurance_used: bool = False
    room: OptStr = None


class EncounterUpdate(Versioned):
    chief_complaint: Str
    is_priority: bool = False
    insurance_used: bool = False
    room: OptStr = None


class EncounterOut(ORM):
    id: int
    code: str
    patient: PatientBrief
    department: DepartmentOut
    attending_doctor: AccountBrief | None
    room: str | None
    registered_at: datetime
    registered_date: date
    queue_number: int
    status: str
    chief_complaint: str
    is_priority: bool
    insurance_used: bool
    completed_at: datetime | None
    version: int


# ---------- vital signs ----------
class VitalsIn(BaseModel):
    pulse: int = Field(ge=20, le=250)
    systolic_bp: int = Field(ge=50, le=300)
    diastolic_bp: int = Field(ge=20, le=200)
    temperature: float = Field(ge=30, le=45)
    respiratory_rate: int = Field(ge=5, le=80)
    height_cm: float = Field(ge=30, le=250)
    weight_kg: float = Field(ge=1, le=400)
    spo2: int | None = Field(default=None, ge=50, le=100)
    measured_at: datetime | None = None

    @model_validator(mode="after")
    def _bp(self):
        if self.diastolic_bp >= self.systolic_bp:
            raise ValueError("Diastolic pressure must be lower than systolic pressure")
        return self


class VitalsUpdate(VitalsIn, Versioned):
    pass


class VitalsOut(ORM):
    id: int
    encounter_id: int
    measured_at: datetime
    pulse: int
    systolic_bp: int
    diastolic_bp: int
    temperature: float
    respiratory_rate: int
    height_cm: float
    weight_kg: float
    spo2: int | None
    bmi: float
    version: int


# ---------- examination / diagnosis ----------
class ExaminationIn(BaseModel):
    symptoms: OptStr = None
    findings: OptStr = None
    treatment_plan: OptStr = None
    version: int | None = None


class ExaminationOut(ORM):
    id: int
    encounter_id: int
    symptoms: str | None
    findings: str | None
    treatment_plan: str | None
    version: int


class DiagnosisIn(BaseModel):
    icd10_code: Str
    type: DiagnosisType
    is_primary: bool = False
    note: OptStr = None


class DiagnosisUpdate(DiagnosisIn, Versioned):
    pass


class DiagnosisOut(ORM):
    id: int
    encounter_id: int
    icd10: Icd10Out
    type: str
    is_primary: bool
    note: str | None
    diagnosed_at: datetime
    version: int


# ---------- medical history ----------
class HistoryIn(BaseModel):
    category: HistoryCategory
    name: Str
    icd10_code: OptStr = None
    ingredient_code: OptStr = None
    status: HistoryStatus = HistoryStatus.ACTIVE
    occurred_on: date | None = None
    note: OptStr = None

    @model_validator(mode="after")
    def _codes(self):
        c = self.category
        if c == HistoryCategory.HABIT:
            self.icd10_code = self.ingredient_code = None
        elif c == HistoryCategory.ALLERGY:
            if not (self.icd10_code or self.ingredient_code):
                raise ValueError("An allergy needs an ICD-10 code or an active ingredient")
        else:
            if not self.icd10_code:
                raise ValueError("An ICD-10 code is required for this category")
            self.ingredient_code = None
        if self.occurred_on and self.occurred_on > local_today():
            raise ValueError("Date of occurrence cannot be in the future")
        return self


class HistoryUpdate(HistoryIn, Versioned):
    pass


class HistoryOut(ORM):
    id: int
    patient_id: int
    category: str
    name: str
    icd10: Icd10Out | None
    ingredient: IngredientOut | None
    status: str
    occurred_on: date | None
    note: str | None
    version: int


# ---------- prescriptions ----------
class RxItemIn(BaseModel):
    drug_code: Str
    dosage: Str
    quantity: int = Field(gt=0, le=10000)
    instructions: Str
    route: OptStr = None
    frequency: OptStr = None
    duration_days: int | None = Field(default=None, gt=0, le=365)


class PrescriptionIn(BaseModel):
    note: OptStr = None
    items: list[RxItemIn] = Field(min_length=1)


class PrescriptionUpdate(PrescriptionIn, Versioned):
    pass


class RxItemOut(ORM):
    id: int
    drug: DrugOut
    strength: str
    dosage: str
    route: str | None
    frequency: str | None
    duration_days: int | None
    quantity: int
    instructions: str | None


class PrescriptionOut(ORM):
    id: int
    encounter_id: int
    doctor: AccountBrief
    prescribed_at: datetime
    status: str
    note: str | None
    items: list[RxItemOut]
    version: int


# ---------- paraclinical ----------
class OrderIn(BaseModel):
    service_codes: list[str] = Field(min_length=1)
    clinical_note: OptStr = None


class OrderUpdate(Versioned):
    service_code: Str
    clinical_note: OptStr = None


class EncounterBrief(ORM):
    id: int
    code: str
    status: str
    patient: PatientBrief
    department: DepartmentOut


class OrderOut(ORM):
    id: int
    encounter: EncounterBrief
    service: ServiceOut
    type: str
    ordering_doctor: AccountBrief
    ordered_at: datetime
    status: str
    clinical_note: str | None
    version: int


class LabItemIn(BaseModel):
    loinc_internal_code: Str
    value: float


class LabResultIn(BaseModel):
    conclusion: OptStr = None
    items: list[LabItemIn] = Field(min_length=1)
    submit: bool = False
    version: int = 1  # of the result the technician saw; 1 = nothing saved yet


class LabItemOut(ORM):
    id: int
    loinc: LoincOut
    value: float
    unit: str | None
    ref_low: float | None
    ref_high: float | None
    flag: str | None


class LabResultOut(ORM):
    id: int
    order_id: int
    conclusion: str | None
    submitted_at: datetime | None
    items: list[LabItemOut]
    version: int


class ImagingResultIn(BaseModel):
    conclusion: OptStr = None
    submit: bool = False
    version: int = 1  # of the result the technician saw; 1 = nothing saved yet


class ImageOut(ORM):
    id: int
    original_name: str
    mime: str
    size: int
    uploaded_at: datetime


class ImagingResultOut(ORM):
    id: int
    order_id: int
    conclusion: str | None
    submitted_at: datetime | None
    images: list[ImageOut]
    version: int


class OrderResultOut(BaseModel):
    order: OrderOut
    lab: LabResultOut | None = None
    imaging: ImagingResultOut | None = None


# ---------- disposition ----------
class DispositionItemIn(BaseModel):
    type: DispositionType
    follow_up_date: date | None = None
    target_department_id: int | None = None
    note: OptStr = None

    @model_validator(mode="after")
    def _req(self):
        if self.type == DispositionType.FOLLOW_UP:
            if not self.follow_up_date or self.follow_up_date <= local_today():
                raise ValueError("A follow-up needs a future date")
        if self.type == DispositionType.TRANSFER and not self.target_department_id:
            raise ValueError("A transfer needs a target department")
        return self


class DispositionIn(BaseModel):
    items: list[DispositionItemIn] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique(self):
        types = [i.type for i in self.items]
        if len(types) != len(set(types)):
            raise ValueError("Each disposition type can be chosen once")
        if DispositionType.DEATH in types and len(types) > 1:
            raise ValueError("Death cannot be combined with another disposition")
        return self


class DispositionOut(ORM):
    id: int
    type: str
    follow_up_date: date | None
    target_department: DepartmentOut | None
    note: str | None
    confirmed_at: datetime


# ---------- audit ----------
class AuditOut(ORM):
    id: int
    entity: str
    entity_id: str
    action: str
    actor_id: int | None
    actor_name: str | None = None
    actor_username: str | None = None
    at: datetime
    changes: dict
