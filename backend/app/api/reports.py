"""UC55–58 operational reports for administrators."""

from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select

from app.core.clock import local_today
from app.core.deps import DB, require
from app.core.errors import AppError
from app.core.rbac import Perm
from app.models import Account, Department, Encounter, MedicalService, OrderStatus, ParaclinicalOrder

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/summary")
def summary(
    db: DB, _: Annotated[Account, Depends(require(Perm.REPORT_READ))],
    date_from: date | None = None, date_to: date | None = None, top: int = 10,
):
    date_to = date_to or local_today()
    date_from = date_from or date_to - timedelta(days=13)
    if date_from > date_to:
        raise AppError(422, "INVALID_RANGE", "date_from must be before date_to")

    in_range = Encounter.registered_date.between(date_from, date_to)
    per_day_rows = dict(
        db.execute(
            select(Encounter.registered_date, func.count())
            .where(in_range)
            .group_by(Encounter.registered_date)
        ).all()
    )
    days = (date_to - date_from).days + 1
    per_day = [
        {"date": (date_from + timedelta(d)).isoformat(), "count": per_day_rows.get(date_from + timedelta(d), 0)}
        for d in range(days)
    ]

    ordered = (
        func.date(ParaclinicalOrder.ordered_at).between(date_from, date_to),
        ParaclinicalOrder.status != OrderStatus.CANCELLED,
    )
    top_services = db.execute(
        select(MedicalService.code, MedicalService.name, MedicalService.type, func.count(ParaclinicalOrder.id))
        .join(ParaclinicalOrder, ParaclinicalOrder.service_code == MedicalService.code)
        .where(*ordered)
        .group_by(MedicalService.code)
        .order_by(func.count(ParaclinicalOrder.id).desc(), MedicalService.name)
        .limit(max(1, min(top, 50)))
    ).all()

    per_dept = db.execute(
        select(Department.code, Department.name, func.count(Encounter.id))
        .outerjoin(Encounter, (Encounter.department_id == Department.id) & in_range)
        .group_by(Department.id)
        .order_by(func.count(Encounter.id).desc(), Department.name)
    ).all()

    return {
        "date_from": date_from,
        "date_to": date_to,
        "total_encounters": sum(d["count"] for d in per_day),
        "total_orders": db.scalar(select(func.count(ParaclinicalOrder.id)).where(*ordered)),
        "encounters_per_day": per_day,
        "top_services": [{"code": c, "name": n, "type": t, "count": k} for c, n, t, k in top_services],
        "encounters_per_department": [{"code": c, "name": n, "count": k} for c, n, k in per_dept],
    }
