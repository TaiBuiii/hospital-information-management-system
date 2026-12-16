"""UC30–34 paraclinical orders (doctor), the paraclinical worklist, UC38–39 imaging and UC42–44 lab results."""

import uuid
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy import func, or_, select

from app.api.catalog import match
from app.core.audit import record_update
from app.core.config import settings
from app.core.crud import Page, check_version, get_or_404, paginate
from app.core.deps import DB, require
from app.core.errors import AppError, conflict, forbidden
from app.core.rbac import Perm, Role
from app.models import (
    Account,
    Encounter,
    ImagingResult,
    ImagingResultImage,
    LabResult,
    LabResultItem,
    Loinc,
    MedicalService,
    OrderStatus,
    ParaclinicalOrder,
    ParaclinicalType,
    Patient,
)
from app.schemas import (
    ImageOut,
    ImagingResultIn,
    ImagingResultOut,
    LabResultIn,
    LabResultOut,
    OrderIn,
    OrderOut,
    OrderResultOut,
    OrderUpdate,
)
from app.services.encounter_flow import (
    Event,
    ensure_doctor_can_edit,
    ensure_not_completed,
    lock_encounter,
    settle_orders_if_done,
    transition,
)

router = APIRouter(tags=["paraclinical"])

ALLOWED_MIME = {"image/jpeg", "image/png", "application/pdf"}


def _user(perm: Perm):
    return Annotated[Account, Depends(require(perm))]


# ---------- doctor side ----------
@router.get("/encounters/{encounter_id}/orders", response_model=list[OrderOut])
def list_orders(encounter_id: int, db: DB, _: _user(Perm.ORDER_READ)):
    return db.scalars(
        select(ParaclinicalOrder)
        .where(ParaclinicalOrder.encounter_id == encounter_id)
        .order_by(ParaclinicalOrder.ordered_at.desc())
    ).all()


@router.post("/encounters/{encounter_id}/orders", response_model=list[OrderOut], status_code=201)
def add_orders(encounter_id: int, body: OrderIn, db: DB, user: _user(Perm.ORDER_WRITE)):
    enc = get_or_404(db, Encounter, encounter_id, "Encounter")
    lock_encounter(db, enc)
    ensure_doctor_can_edit(enc, user)
    orders = []
    for code in dict.fromkeys(body.service_codes):
        svc = get_or_404(db, MedicalService, code, f"Service {code}")
        orders.append(
            ParaclinicalOrder(
                encounter_id=enc.id, service_code=svc.code, type=svc.type, ordering_doctor_id=user.id,
                status=OrderStatus.ORDERED, clinical_note=body.clinical_note,
            )
        )
    db.add_all(orders)
    transition(enc, Event.ORDER_PLACED)
    db.commit()
    for o in orders:
        db.refresh(o)
    return orders


def _order(db, order_id: int) -> ParaclinicalOrder:
    return get_or_404(db, ParaclinicalOrder, order_id, "Order")


def _locked_order(db, order_id: int) -> ParaclinicalOrder:
    """The order re-read under its encounter's lock, for writing."""
    order = _order(db, order_id)
    lock_encounter(db, order.encounter)
    db.refresh(order)
    return order


@router.put("/orders/{order_id}", response_model=OrderOut)
def update_order(order_id: int, body: OrderUpdate, db: DB, user: _user(Perm.ORDER_WRITE)):
    order = _locked_order(db, order_id)
    ensure_doctor_can_edit(order.encounter, user)
    if order.status != OrderStatus.ORDERED:
        raise conflict("ORDER_NOT_EDITABLE", "Only orders not yet received can be changed")
    svc = get_or_404(db, MedicalService, body.service_code, "Service")
    check_version(order, body.version)
    order.service_code, order.type, order.clinical_note = svc.code, svc.type, body.clinical_note
    db.commit()
    db.refresh(order)
    return order


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order(order_id: int, db: DB, user: _user(Perm.ORDER_WRITE)):
    order = _locked_order(db, order_id)
    ensure_doctor_can_edit(order.encounter, user)
    if order.status not in (OrderStatus.ORDERED, OrderStatus.RECEIVED):
        raise conflict("ORDER_NOT_CANCELLABLE", "Orders in progress or completed cannot be cancelled")
    order.status = OrderStatus.CANCELLED
    order.version += 1
    settle_orders_if_done(db, order.encounter)
    db.commit()
    db.refresh(order)
    return order


@router.get("/orders/{order_id}/result", response_model=OrderResultOut)
def view_result(order_id: int, db: DB, user: _user(Perm.RESULT_READ)):
    """UC34: doctors only see submitted results; paraclinical staff also see their drafts."""
    order = _order(db, order_id)
    _ensure_type(user, order)
    lab = db.scalar(select(LabResult).where(LabResult.order_id == order.id))
    img = db.scalar(select(ImagingResult).where(ImagingResult.order_id == order.id))
    if user.role != Role.PARACLINICAL:
        lab = lab if lab and lab.submitted_at else None
        img = img if img and img.submitted_at else None
    return OrderResultOut(order=OrderOut.model_validate(order), lab=lab, imaging=img)


# ---------- paraclinical worklist ----------
def _ensure_type(user: Account, order: ParaclinicalOrder) -> None:
    if user.role == Role.PARACLINICAL and user.paraclinical_type != order.type:
        raise forbidden("WRONG_PARACLINICAL_TYPE", "This order belongs to another paraclinical unit")


@router.get("/orders/worklist", response_model=Page[OrderOut])
def worklist(
    db: DB, user: _user(Perm.ORDER_RECEIVE),
    status: Annotated[list[OrderStatus] | None, Query()] = None, on: date | None = None, q: str | None = None,
    page: int = 1, size: int = 50,
):
    stmt = (
        select(ParaclinicalOrder)
        .join(ParaclinicalOrder.encounter)
        .join(Encounter.patient)
        .where(ParaclinicalOrder.type == user.paraclinical_type)
    )
    if status:
        stmt = stmt.where(ParaclinicalOrder.status.in_([s.value for s in status]))
    if on:
        stmt = stmt.where(func.date(ParaclinicalOrder.ordered_at) == on)
    if q:
        full = func.concat(Patient.surname, " ", Patient.forename)
        stmt = stmt.where(or_(Patient.cccd.like(f"{q}%"), Encounter.code.ilike(f"%{q}%"), match(full, q)))
    stmt = stmt.order_by(Encounter.is_priority.desc(), ParaclinicalOrder.ordered_at)
    items, total = paginate(db, stmt, page, size)
    return Page(items=items, total=total, page=page, size=size)


def _receive(order: ParaclinicalOrder, user: Account) -> None:
    if order.status == OrderStatus.ORDERED:
        order.status = OrderStatus.RECEIVED
        order.received_by = user.id
        order.version += 1


@router.post("/orders/{order_id}/receive", response_model=OrderOut)
def receive_order(order_id: int, db: DB, user: _user(Perm.ORDER_RECEIVE)):
    order = _locked_order(db, order_id)
    _ensure_type(user, order)
    if order.status != OrderStatus.ORDERED:
        raise conflict("ORDER_NOT_RECEIVABLE", "Only new orders can be received")
    _receive(order, user)
    db.commit()
    db.refresh(order)
    return order


def _writable_order(db, order_id: int, user: Account, kind: ParaclinicalType) -> ParaclinicalOrder:
    order = _locked_order(db, order_id)
    _ensure_type(user, order)
    if order.type != kind:
        raise conflict("WRONG_ORDER_TYPE", f"This is not a {kind} order")
    if order.status == OrderStatus.CANCELLED:
        raise conflict("ORDER_CANCELLED", "The order was cancelled")
    ensure_not_completed(order.encounter)
    _receive(order, user)
    db.flush()  # before the result rows: their trigger updates this order in the database
    return order


def _after_result_saved(db, order: ParaclinicalOrder) -> None:
    before = order.status
    db.flush()
    db.refresh(order)  # status was changed by trigger trg_*_result_status
    if order.status != before:
        record_update(db, order, {"status": (before, order.status)})
    settle_orders_if_done(db, order.encounter)


# ---------- lab results (UC42–44) ----------
@router.put("/orders/{order_id}/lab-result", response_model=LabResultOut)
def save_lab_result(order_id: int, body: LabResultIn, db: DB, user: _user(Perm.RESULT_WRITE)):
    order = _writable_order(db, order_id, user, ParaclinicalType.LAB)
    codes = [i.loinc_internal_code for i in body.items]
    if len(codes) != len(set(codes)):
        raise AppError(422, "DUPLICATE_TEST_PARAMETER", "Each test parameter can appear once")
    result = db.scalar(select(LabResult).where(LabResult.order_id == order.id))
    if result is None:
        result = LabResult(order_id=order.id, version=1)
        db.add(result)
    check_version(result, body.version)
    items = []
    for it in body.items:
        loinc = get_or_404(db, Loinc, it.loinc_internal_code, f"LOINC {it.loinc_internal_code}")
        items.append(
            LabResultItem(
                loinc_internal_code=loinc.internal_code, value=it.value, unit=loinc.unit,
                ref_low=loinc.ref_low, ref_high=loinc.ref_high,
            )
        )
    result.items = items
    result.conclusion = body.conclusion
    result.performed_by = user.id
    if body.submit and result.submitted_at is None:
        result.submitted_at = datetime.now(UTC)
    _after_result_saved(db, order)
    db.commit()
    db.refresh(result)
    return result


# ---------- imaging results (UC38–39) ----------
def _imaging(db, order: ParaclinicalOrder, user: Account) -> ImagingResult:
    result = db.scalar(select(ImagingResult).where(ImagingResult.order_id == order.id))
    if result is None:
        result = ImagingResult(order_id=order.id, performed_by=user.id)
        db.add(result)
        db.flush()
    return result


@router.put("/orders/{order_id}/imaging-result", response_model=ImagingResultOut)
def save_imaging_result(order_id: int, body: ImagingResultIn, db: DB, user: _user(Perm.RESULT_WRITE)):
    order = _writable_order(db, order_id, user, ParaclinicalType.IMAGING)
    result = _imaging(db, order, user)
    check_version(result, body.version)
    result.conclusion = body.conclusion
    result.performed_by = user.id
    submitted = result.submitted_at is not None
    if (body.submit or submitted) and (not result.images or not body.conclusion):
        raise AppError(422, "IMAGING_INCOMPLETE", "Upload at least one image and enter a conclusion")
    if body.submit and not submitted:
        result.submitted_at = datetime.now(UTC)
    _after_result_saved(db, order)
    db.commit()
    db.refresh(result)
    return result


@router.post("/orders/{order_id}/imaging-result/images", response_model=ImageOut, status_code=201)
def upload_image(order_id: int, db: DB, user: _user(Perm.RESULT_WRITE), file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_MIME:
        raise AppError(422, "UNSUPPORTED_FILE", "Only JPG, PNG or PDF files are accepted")
    limit = settings.max_upload_mb * 1024 * 1024
    data = file.file.read(limit + 1)  # never more than the limit in memory
    if len(data) > limit:
        raise AppError(422, "FILE_TOO_LARGE", f"Files are limited to {settings.max_upload_mb} MB")
    order = _writable_order(db, order_id, user, ParaclinicalType.IMAGING)
    result = _imaging(db, order, user)
    ext = {"image/jpeg": ".jpg", "image/png": ".png", "application/pdf": ".pdf"}[file.content_type]
    rel = f"imaging/{order.id}/{uuid.uuid4().hex}{ext}"
    path = Path(settings.upload_dir) / rel
    img = ImagingResultImage(
        imaging_result_id=result.id, file_path=rel, original_name=file.filename or path.name,
        mime=file.content_type, size=len(data),
    )
    if settings.file_storage == "db":
        img.content = data
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    db.add(img)
    _after_result_saved(db, order)
    db.commit()
    db.refresh(img)
    return img


@router.delete("/imaging-images/{image_id}", status_code=204)
def delete_image(image_id: int, db: DB, user: _user(Perm.RESULT_WRITE)):
    img = get_or_404(db, ImagingResultImage, image_id, "Image")
    result = db.get(ImagingResult, img.imaging_result_id)
    order = _writable_order(db, result.order_id, user, ParaclinicalType.IMAGING)
    if result.submitted_at and len(result.images) <= 1:
        raise conflict("LAST_IMAGE", "A submitted result must keep at least one image")
    db.delete(img)
    _after_result_saved(db, order)
    db.commit()


@router.get("/imaging-images/{image_id}/file")
def image_file(image_id: int, db: DB, user: _user(Perm.RESULT_READ)):
    img = get_or_404(db, ImagingResultImage, image_id, "Image")
    result = db.get(ImagingResult, img.imaging_result_id)
    order = _order(db, result.order_id)
    _ensure_type(user, order)
    if user.role != Role.PARACLINICAL and not result.submitted_at:
        raise forbidden("RESULT_NOT_RELEASED", "The result is not released yet")
    if img.content is not None:
        disposition = f"attachment; filename*=utf-8''{quote(img.original_name)}"
        return Response(img.content, media_type=img.mime, headers={"Content-Disposition": disposition})
    path = Path(settings.upload_dir) / img.file_path
    if not path.is_file():
        raise AppError(404, "NOT_FOUND", "File missing")
    return FileResponse(path, media_type=img.mime, filename=img.original_name)


@router.get("/orders/{order_id}", response_model=OrderOut)
def get_order(order_id: int, db: DB, user: _user(Perm.ORDER_READ)):
    order = _order(db, order_id)
    _ensure_type(user, order)
    return order
