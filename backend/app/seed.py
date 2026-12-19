"""Seed data.

    uv run python -m app.seed catalogs   # departments, ICD-10, drugs, LOINC, services (idempotent)
    uv run python -m app.seed admin      # admin account from ADMIN_USERNAME / ADMIN_PASSWORD
    uv run python -m app.seed demo       # demo staff, patients and encounters (only when DB has no patients)
    uv run python -m app.seed all        # catalogs + admin (+ demo when SEED_DEMO=1)
"""

import csv
import random
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.core.clock import local_today
from app.core.config import settings
from app.core.db import SessionLocal
from app.core.security import hash_password
from app.models import (
    Account,
    ActiveIngredient,
    Department,
    Diagnosis,
    Drug,
    Encounter,
    EncounterDisposition,
    Examination,
    Icd10,
    LabResult,
    LabResultItem,
    Loinc,
    MedicalHistory,
    MedicalService,
    ParaclinicalOrder,
    Patient,
    Prescription,
    PrescriptionItem,
    VitalSigns,
    drug_ingredient,
    service_loinc,
)

SEEDS = Path(__file__).resolve().parent.parent / "seeds"


def _rows(name: str) -> list[dict]:
    with open(SEEDS / name, encoding="utf-8", newline="") as f:
        return [{k: (v.strip() or None) for k, v in r.items()} for r in csv.DictReader(f)]


def _upsert(db: Session, model, rows: list[dict], key: str) -> None:
    if not rows:
        return
    stmt = pg_insert(model.__table__).values(rows)
    cols = {c: stmt.excluded[c] for c in rows[0] if c != key}
    db.execute(stmt.on_conflict_do_update(index_elements=[key], set_=cols))


def _num(v: str | None) -> float | None:
    return float(v) if v is not None else None


def seed_catalogs(db: Session) -> None:
    _upsert(db, Department, _rows("departments.csv"), "code")
    _upsert(db, Icd10, _rows("icd10.csv"), "code")
    _upsert(db, ActiveIngredient, _rows("ingredients.csv"), "code")

    drugs = _rows("drugs.csv")
    _upsert(db, Drug, [{k: d[k] for k in ("code", "name", "strength", "form", "unit")} for d in drugs], "code")
    links = [{"drug_code": d["code"], "ingredient_code": i} for d in drugs for i in d["ingredients"].split("|")]
    db.execute(pg_insert(drug_ingredient).values(links).on_conflict_do_nothing())

    loinc = _rows("loinc.csv")
    for r in loinc:
        r["ref_low"], r["ref_high"] = _num(r["ref_low"]), _num(r["ref_high"])
    _upsert(db, Loinc, loinc, "internal_code")

    services = _rows("services.csv")
    _upsert(db, MedicalService, [{k: s[k] for k in ("code", "name", "type", "description")} for s in services], "code")
    links = [
        {"service_code": s["code"], "loinc_internal_code": c}
        for s in services
        if s["loinc"]
        for c in s["loinc"].split("|")
    ]
    db.execute(pg_insert(service_loinc).values(links).on_conflict_do_nothing())
    db.commit()
    print(f"catalogs: {len(drugs)} drugs, {len(loinc)} loinc, {len(services)} services")


def seed_admin(db: Session) -> None:
    if db.scalar(select(Account).where(Account.username == settings.admin_username)):
        return
    db.add(
        Account(
            username=settings.admin_username,
            password_hash=hash_password(settings.admin_password),
            full_name="Quản trị viên",
            role="ADMIN",
        )
    )
    db.commit()
    print(f"admin account '{settings.admin_username}' created")


# ---------------- demo ----------------

STAFF = [
    ("letan", "Nguyễn Thị Lễ Tân", "RECEPTIONIST", None, None),
    ("dieuduong", "Trần Thị Điều Dưỡng", "NURSE", None, "NOI"),
    ("bsnoi", "BS. Lê Văn Nội", "DOCTOR", None, "NOI"),
    ("bstim", "BS. Phạm Thị Tim", "DOCTOR", None, "TIM"),
    ("bsnhi", "BS. Hoàng Văn Nhi", "DOCTOR", None, "NHI"),
    ("ktvxn", "KTV. Võ Thị Xét Nghiệm", "PARACLINICAL", "LAB", None),
    ("ktvcdha", "KTV. Đỗ Văn Hình Ảnh", "PARACLINICAL", "IMAGING", None),
]

SURNAMES = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng", "Bùi", "Đỗ"]
MIDDLE = ["Văn", "Thị", "Hữu", "Minh", "Ngọc", "Thanh", "Đức", "Thu", "Quốc", "Bích"]
FORENAMES = ["An", "Bình", "Châu", "Dũng", "Hà", "Hùng", "Lan", "Long", "Mai", "Nam", "Phúc", "Quân", "Tâm", "Trang",
             "Tú", "Vy", "Yến", "Khoa", "Linh", "Sơn"]
STREETS = ["Lê Lợi", "Nguyễn Huệ", "Trần Hưng Đạo", "Hai Bà Trưng", "Võ Văn Tần", "Điện Biên Phủ", "Cách Mạng Tháng 8"]
DISTRICTS = ["Quận 1", "Quận 3", "Quận 5", "Quận 10", "Bình Thạnh", "Thủ Đức", "Gò Vấp"]

CASES = [
    # (dept, complaint, icd10, drug codes, lab service)
    ("NOI", "Sốt, ho, đau họng 3 ngày", "J02", ["D001", "D004"], "XN001"),
    ("NOI", "Đau thượng vị, ợ chua", "K29", ["D011", "D014"], None),
    ("NOI", "Mệt mỏi, khát nhiều, tiểu nhiều", "E11.9", ["D022"], "XN003"),
    ("TIM", "Đau đầu, chóng mặt, huyết áp cao", "I10", ["D015", "D020"], "XN006"),
    ("TIM", "Hồi hộp, đánh trống ngực", "I48", ["D019", "D024"], "XN008"),
    ("NHI", "Tiêu chảy 2 ngày, nôn", "A09", ["D040", "D046"], "XN001"),
    ("NHI", "Sổ mũi, hắt hơi, ngứa mũi", "J30", ["D029"], None),
    ("NOI", "Đau khớp ngón chân cái sưng nóng", "M10", ["D037", "D034"], "XN007"),
]

# value generators per LOINC: mostly normal, sometimes abnormal
LAB_VALUES = {
    "WBC": (4, 13), "RBC": (3.9, 5.4), "HGB": (110, 160), "HCT": (35, 48), "PLT": (160, 380), "MCV": (82, 98),
    "NEU": (45, 82), "LYM": (15, 40), "HBA1C": (5.5, 9.5), "CHOL": (4.0, 7.2), "TG": (1.0, 3.5), "HDL": (0.8, 1.6),
    "LDL": (2.0, 4.8), "NA": (134, 145), "K": (3.4, 5.1), "CL": (97, 106), "URIC": (300, 560),
}


def _rand_patient(rng: random.Random, i: int) -> Patient:
    gender = rng.choice(["MALE", "FEMALE"])
    middle = "Thị" if gender == "FEMALE" and rng.random() < 0.7 else rng.choice(MIDDLE)
    dob = date(rng.randint(1950, 2020), rng.randint(1, 12), rng.randint(1, 28))
    has_ins = rng.random() < 0.7
    return Patient(
        cccd=f"0792{rng.randint(10, 99)}{i:06d}",
        surname=f"{rng.choice(SURNAMES)} {middle}",
        forename=rng.choice(FORENAMES),
        dob=dob,
        gender=gender,
        address=f"{rng.randint(1, 300)} {rng.choice(STREETS)}, {rng.choice(DISTRICTS)}, TP. Hồ Chí Minh",
        phone=f"09{rng.randint(10_000_000, 99_999_999)}",
        insurance_number=f"DN47{rng.randint(10**10, 10**11 - 1)}" if has_ins else None,
        insurance_expiry=date(2027, 12, 31) if has_ins else None,
    )


def seed_demo(db: Session) -> None:
    if db.scalar(select(func.count()).select_from(Patient)):
        print("demo: patients already exist, skipped")
        return
    rng = random.Random(42)
    depts = {d.code: d for d in db.scalars(select(Department))}
    staff: dict[str, Account] = {}
    pw = hash_password(settings.demo_password)
    for username, name, role, ptype, dept in STAFF:
        acc = db.scalar(select(Account).where(Account.username == username))
        if not acc:
            acc = Account(username=username, password_hash=pw, full_name=name, role=role, paraclinical_type=ptype,
                          department_id=depts[dept].id if dept else None)
            db.add(acc)
        staff[username] = acc
    db.flush()
    doctor_for = {"NOI": staff["bsnoi"], "TIM": staff["bstim"], "NHI": staff["bsnhi"]}

    patients = [_rand_patient(rng, i) for i in range(1, 31)]
    db.add_all(patients)
    db.flush()

    # medical history for a few patients
    db.add_all([
        MedicalHistory(patient_id=patients[0].id, category="ALLERGY", name="Dị ứng Penicillin",
                       ingredient_code="PENI", note="Nổi mề đay toàn thân"),
        MedicalHistory(patient_id=patients[0].id, category="PERSONAL", name="Tăng huyết áp", icd10_code="I10",
                       occurred_on=date(2019, 5, 1)),
        MedicalHistory(patient_id=patients[0].id, category="HABIT", name="Hút thuốc lá 10 năm"),
        MedicalHistory(patient_id=patients[1].id, category="FAMILY", name="Bố bị đái tháo đường",
                       icd10_code="Z83.3"),
        MedicalHistory(patient_id=patients[2].id, category="PERSONAL", name="Viêm dạ dày", icd10_code="K29",
                       status="RESOLVED", occurred_on=date(2022, 3, 10)),
    ])

    today = local_today()
    queue: dict[tuple[date, int], int] = {}

    def new_encounter(p: Patient, dept_code: str, day: date, complaint: str, status: str) -> Encounter:
        dept = depts[dept_code]
        q = queue[(day, dept.id)] = queue.get((day, dept.id), 0) + 1
        at = datetime.combine(day, time(7, 30), tzinfo=ZoneInfo(settings.timezone)) + timedelta(minutes=12 * q)
        enc = Encounter(
            code=f"KB{day:%y%m%d}-{dept.code}-{q:03d}", patient_id=p.id, department_id=dept.id,
            registered_at=at, registered_date=day, queue_number=q, status=status, chief_complaint=complaint,
            insurance_used=bool(p.insurance_number), created_by=staff["letan"].id, room=f"P.{100 + dept.id}",
        )
        db.add(enc)
        db.flush()
        return enc

    def add_vitals(enc: Encounter, p: Patient) -> None:
        child = p.dob.year > today.year - 14
        sys_bp = rng.randint(100, 165)
        db.add(VitalSigns(
            encounter_id=enc.id, measured_at=enc.registered_at + timedelta(minutes=10),
            pulse=rng.randint(65, 105), systolic_bp=sys_bp, diastolic_bp=sys_bp - rng.randint(30, 50),
            temperature=round(rng.uniform(36.4, 38.8), 1), respiratory_rate=rng.randint(16, 24),
            height_cm=rng.randint(100, 140) if child else rng.randint(150, 178),
            weight_kg=rng.randint(15, 40) if child else rng.randint(45, 85),
            spo2=rng.randint(94, 100),
            measured_by=staff["dieuduong"].id,
        ))

    # 14 days of completed encounters, a few per day
    for offset in range(14, 0, -1):
        day = today - timedelta(days=offset)
        for _ in range(rng.randint(2, 5)):
            p = rng.choice(patients)
            dept_code, complaint, icd, drugs, lab = rng.choice(CASES)
            doctor = doctor_for[dept_code]
            enc = new_encounter(p, dept_code, day, complaint, "COMPLETED")
            enc.attending_doctor_id = doctor.id
            enc.completed_at = enc.registered_at + timedelta(hours=2)
            add_vitals(enc, p)
            db.add(Examination(encounter_id=enc.id, symptoms=complaint, findings="Tỉnh, tiếp xúc tốt.",
                               treatment_plan="Điều trị ngoại trú, tái khám khi cần.", doctor_id=doctor.id))
            dx = Diagnosis(encounter_id=enc.id, icd10_code=icd, type="FINAL", is_primary=True, doctor_id=doctor.id)
            db.add(dx)
            db.flush()
            if lab:
                _completed_lab(db, rng, enc, lab, doctor, staff["ktvxn"])
            rx = Prescription(encounter_id=enc.id, doctor_id=doctor.id)
            for code in drugs:
                drug = db.get(Drug, code)
                rx.items.append(PrescriptionItem(
                    drug_code=code, strength=drug.strength, dosage=f"1 {drug.unit}", route="Uống",
                    frequency="2 lần/ngày", duration_days=5, quantity=10, instructions="Uống sau ăn",
                ))
            db.add(rx)
            db.add(EncounterDisposition(encounter_id=enc.id, type="DISCHARGED_WITH_RX", doctor_id=doctor.id))

    # today: encounters in several workflow states
    plan = ["REGISTERED", "REGISTERED", "WAITING_EXAM", "WAITING_EXAM", "WAITING_EXAM", "IN_PROGRESS",
            "WAITING_RESULTS", "WAITING_RESULTS", "RESULTS_REVIEW"]
    for status, p in zip(plan, rng.sample(patients, len(plan)), strict=True):
        dept_code, complaint, icd, _, lab = rng.choice([c for c in CASES if c[0] == "NOI"])
        enc = new_encounter(p, dept_code, today, complaint, status)
        if status != "REGISTERED":
            add_vitals(enc, p)
        if status in ("IN_PROGRESS", "WAITING_RESULTS", "RESULTS_REVIEW"):
            enc.attending_doctor_id = staff["bsnoi"].id
            db.add(Diagnosis(encounter_id=enc.id, icd10_code=icd, type="PROVISIONAL", is_primary=True,
                             doctor_id=staff["bsnoi"].id))
        if status == "RESULTS_REVIEW":
            _completed_lab(db, rng, enc, lab or "XN001", staff["bsnoi"], staff["ktvxn"])
        if status == "WAITING_RESULTS":
            db.add(ParaclinicalOrder(encounter_id=enc.id, service_code=lab or "XN001", type="LAB",
                                     ordering_doctor_id=staff["bsnoi"].id, clinical_note="Kiểm tra"))
            db.add(ParaclinicalOrder(encounter_id=enc.id, service_code="HA001", type="IMAGING",
                                     ordering_doctor_id=staff["bsnoi"].id))
    db.commit()
    print(f"demo: {len(STAFF)} staff, {len(patients)} patients")


def _completed_lab(db: Session, rng: random.Random, enc: Encounter, service_code: str, doctor: Account,
                   tech: Account) -> None:
    order = ParaclinicalOrder(encounter_id=enc.id, service_code=service_code, type="LAB",
                              ordering_doctor_id=doctor.id, ordered_at=enc.registered_at + timedelta(minutes=30),
                              received_by=tech.id)
    db.add(order)
    db.flush()
    service = db.get(MedicalService, service_code)
    result = LabResult(order_id=order.id, performed_by=tech.id, submitted_at=enc.registered_at + timedelta(hours=1))
    for lo in service.loincs:
        lo_v, hi_v = LAB_VALUES.get(lo.internal_code, (lo.ref_low or 0, lo.ref_high or 10))
        result.items.append(LabResultItem(loinc_internal_code=lo.internal_code, value=round(rng.uniform(lo_v, hi_v), 1),
                                          unit=lo.unit, ref_low=lo.ref_low, ref_high=lo.ref_high))
    db.add(result)
    db.flush()  # trigger marks the order COMPLETED


def main(argv: list[str]) -> None:
    cmd = argv[1] if len(argv) > 1 else "all"
    with SessionLocal() as db:
        if cmd in ("catalogs", "all"):
            seed_catalogs(db)
        if cmd in ("admin", "all"):
            seed_admin(db)
        if cmd == "demo" or (cmd == "all" and settings.seed_demo):
            seed_demo(db)



if __name__ == "__main__":
    main(sys.argv)
