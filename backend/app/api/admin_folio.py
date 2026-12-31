"""
admin_folio.py — A booking's folio: extra charges, payments, refunds, balance.

Mounted under /api/admin. Every change answers with the whole folio.

  GET  /bookings/{id}/folio                       payments.view
  POST /bookings/{id}/charges                     payments.take
  POST /bookings/{id}/charges/{charge_id}/void    payments.refund  (managers)
  POST /bookings/{id}/payments                    payments.take
  POST /bookings/{id}/payments/{payment_id}/refund  payments.refund  (managers)

Removing a charge needs the same permission as a refund: both can hide cash
that was taken. Each change is written to the audit log under the booking.
A refund here only records it; the money itself is handed back by staff.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, FolioCharge, Payment, User
from app.schemas.folio import ChargeCreate, ChargeVoid, Folio, PaymentCreate, RefundCreate
from app.services import audit_service as audit
from app.services import folio

router = APIRouter(tags=["admin-folio"])


def _rule(code: str, message: str):
    return errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, message)


async def _locked(session: AsyncSession, booking_id: int) -> Booking:
    booking = await folio.lock(session, booking_id)
    if booking is None:
        raise errors.booking_not_found(booking_id)
    return booking


async def _already_done(session: AsyncSession, model, booking_id: int, request_id: str | None) -> bool:
    """True when this exact form was saved before (a double click, or a retry after a lost answer)."""
    if request_id is None:
        return False
    owner = (await session.execute(
        select(model.booking_id).where(model.request_id == request_id)
    )).scalar_one_or_none()
    if owner is not None and owner != booking_id:
        raise errors.api_error(status.HTTP_409_CONFLICT, "CONFLICT", "This form was already used. Refresh and try again.")
    return owner is not None


async def _save(session: AsyncSession, request: Request, actor: User, booking: Booking, action: str,
                before: dict | None, after: dict) -> Folio:
    booking_id = booking.id
    audit.record(session, actor_id=actor.id, action=action, entity="booking", entity_id=booking_id,
                 before=before, after=after, request=request)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    return Folio(**await folio.statement(session, booking))


@router.get("/bookings/{booking_id}/folio", response_model=Folio, dependencies=[Depends(require(Perm.PAYMENTS_VIEW))])
async def get_folio(booking_id: int, session: AsyncSession = Depends(get_db)) -> Folio:
    booking = await session.get(Booking, booking_id)
    if booking is None:
        raise errors.booking_not_found(booking_id)
    return Folio(**await folio.statement(session, booking))


@router.post("/bookings/{booking_id}/charges", response_model=Folio, status_code=status.HTTP_201_CREATED)
async def add_charge(
    booking_id: int,
    payload: ChargeCreate,
    request: Request,
    actor: User = Depends(require(Perm.PAYMENTS_TAKE)),
    session: AsyncSession = Depends(get_db),
) -> Folio:
    booking = await _locked(session, booking_id)
    if await _already_done(session, FolioCharge, booking_id, payload.request_id):
        return Folio(**await folio.statement(session, booking))
    session.add(FolioCharge(booking_id=booking_id, description=payload.description, amount=payload.amount,
                            request_id=payload.request_id, created_by=actor.id))
    return await _save(session, request, actor, booking, "folio.charge", None,
                       {"description": payload.description, "amount": payload.amount})


@router.post("/bookings/{booking_id}/charges/{charge_id}/void", response_model=Folio)
async def void_charge(
    booking_id: int,
    charge_id: int,
    payload: ChargeVoid,
    request: Request,
    actor: User = Depends(require(Perm.PAYMENTS_REFUND)),
    session: AsyncSession = Depends(get_db),
) -> Folio:
    booking = await _locked(session, booking_id)
    charge = (await session.execute(
        select(FolioCharge).where(FolioCharge.id == charge_id, FolioCharge.booking_id == booking_id)
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if charge is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "CHARGE_NOT_FOUND", f"Charge #{charge_id} was not found.")
    if charge.voided_at is not None:
        raise _rule("ALREADY_VOIDED", "This charge was already removed.")
    charge.voided_at = datetime.now(timezone.utc)
    charge.voided_by = actor.id
    charge.void_reason = payload.reason
    return await _save(session, request, actor, booking, "folio.void_charge", None,
                       {"description": charge.description, "amount": charge.amount, "reason": payload.reason})


@router.post("/bookings/{booking_id}/payments", response_model=Folio, status_code=status.HTTP_201_CREATED)
async def take_payment(
    booking_id: int,
    payload: PaymentCreate,
    request: Request,
    actor: User = Depends(require(Perm.PAYMENTS_TAKE)),
    session: AsyncSession = Depends(get_db),
) -> Folio:
    booking = await _locked(session, booking_id)
    if await _already_done(session, Payment, booking_id, payload.request_id):
        return Folio(**await folio.statement(session, booking))
    owed = await folio.balance(session, booking)
    if owed <= 0:
        raise _rule("NOTHING_OWED", "Nothing is owed on this booking. Add a charge first if there is one.")
    if payload.amount > owed:
        raise _rule("MORE_THAN_OWED", f"Only {owed:,.2f} EGP is owed on this booking.")
    session.add(Payment(booking_id=booking_id, kind="payment", method=payload.method, amount=payload.amount,
                        reference=payload.reference or None, note=payload.note or None,
                        request_id=payload.request_id, created_by=actor.id))
    return await _save(session, request, actor, booking, "payment.create", None,
                       {"amount": payload.amount, "method": payload.method,
                        **({"reference": payload.reference} if payload.reference else {})})


@router.post("/bookings/{booking_id}/payments/{payment_id}/refund", response_model=Folio,
             status_code=status.HTTP_201_CREATED)
async def refund_payment(
    booking_id: int,
    payment_id: int,
    payload: RefundCreate,
    request: Request,
    actor: User = Depends(require(Perm.PAYMENTS_REFUND)),
    session: AsyncSession = Depends(get_db),
) -> Folio:
    booking = await _locked(session, booking_id)
    if await _already_done(session, Payment, booking_id, payload.request_id):
        return Folio(**await folio.statement(session, booking))
    payment = (await session.execute(
        select(Payment).where(Payment.id == payment_id, Payment.booking_id == booking_id, Payment.kind == "payment")
    )).scalar_one_or_none()
    if payment is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "PAYMENT_NOT_FOUND", f"Payment #{payment_id} was not found.")
    left = await folio.refundable(session, payment)
    if payload.amount > left:
        raise _rule("MORE_THAN_PAID", f"Only {left:,.2f} EGP of this payment can still be refunded.")
    session.add(Payment(booking_id=booking_id, kind="refund", method=payload.method, amount=payload.amount,
                        reference=payload.reference or None, note=payload.reason, refund_of=payment.id,
                        request_id=payload.request_id, created_by=actor.id))
    return await _save(session, request, actor, booking, "payment.refund", None,
                       {"amount": payload.amount, "method": payload.method, "refund_of": payment.id,
                        "reason": payload.reason})
