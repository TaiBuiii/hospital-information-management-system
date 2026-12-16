"""Catalog search: UC19 ICD-10, UC27 drugs, UC32 services, UC46 LOINC, active ingredients, departments."""


from fastapi import APIRouter, Depends
from sqlalchemy import func, or_, select

from app.core.deps import DB, require
from app.core.rbac import Perm
from app.models import ActiveIngredient, Department, Drug, Icd10, Loinc, MedicalService, ParaclinicalType
from app.schemas import DepartmentOut, DrugOut, Icd10Out, IngredientOut, LoincOut, ServiceOut

router = APIRouter(
    prefix="/catalog", tags=["catalog"], dependencies=[Depends(require(Perm.CATALOG_READ))]
)


def match(column, q: str):
    """Case- and accent-insensitive contains (Vietnamese 'dai thao duong' matches 'Đái tháo đường')."""
    return func.unaccent(column).ilike(func.unaccent(f"%{q.strip()}%"))


@router.get("/departments", response_model=list[DepartmentOut])
def departments(db: DB):
    return db.scalars(select(Department).order_by(Department.name)).all()


@router.get("/icd10", response_model=list[Icd10Out])
def icd10(db: DB, q: str = "", limit: int = 20):
    stmt = select(Icd10).order_by(Icd10.code).limit(min(limit, 100))
    if q:
        stmt = stmt.where(or_(Icd10.code.ilike(f"{q.strip()}%"), match(Icd10.name_vi, q), match(Icd10.name_en, q)))
    return db.scalars(stmt).all()


@router.get("/ingredients", response_model=list[IngredientOut])
def ingredients(db: DB, q: str = "", limit: int = 20):
    stmt = select(ActiveIngredient).order_by(ActiveIngredient.name).limit(min(limit, 100))
    if q:
        stmt = stmt.where(or_(ActiveIngredient.code.ilike(f"{q.strip()}%"), match(ActiveIngredient.name, q)))
    return db.scalars(stmt).all()


@router.get("/drugs", response_model=list[DrugOut])
def drugs(db: DB, q: str = "", limit: int = 20):
    stmt = select(Drug).order_by(Drug.name).limit(min(limit, 100))
    if q:
        stmt = stmt.where(
            or_(
                Drug.code.ilike(f"{q.strip()}%"),
                match(Drug.name, q),
                Drug.ingredients.any(match(ActiveIngredient.name, q)),
            )
        )
    return db.scalars(stmt).unique().all()


@router.get("/services", response_model=list[ServiceOut])
def services(db: DB, q: str = "", type: ParaclinicalType | None = None, limit: int = 50):
    stmt = select(MedicalService).order_by(MedicalService.name).limit(min(limit, 200))
    if type:
        stmt = stmt.where(MedicalService.type == type)
    if q:
        stmt = stmt.where(or_(MedicalService.code.ilike(f"{q.strip()}%"), match(MedicalService.name, q)))
    return db.scalars(stmt).unique().all()


@router.get("/loinc", response_model=list[LoincOut])
def loinc(db: DB, q: str = "", service_code: str | None = None, limit: int = 30):
    stmt = select(Loinc).order_by(Loinc.name).limit(min(limit, 100))
    if service_code:
        svc = db.get(MedicalService, service_code)
        codes = [x.internal_code for x in svc.loincs] if svc else []
        if not q:
            stmt = stmt.where(Loinc.internal_code.in_(codes))
    if q:
        stmt = stmt.where(
            or_(
                Loinc.loinc_code.ilike(f"{q.strip()}%"),
                Loinc.internal_code.ilike(f"{q.strip()}%"),
                match(Loinc.name, q),
            )
        )
    return db.scalars(stmt).all()
