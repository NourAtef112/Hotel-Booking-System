"""
folio.py — What a stay costs, what was paid, and what is still owed.

  charges = the room (bookings.total_price) + extra charges that aren't voided
  paid    = payments − refunds
  balance = charges − paid      (below zero: money to give back)

The room is charged only while the stay is on: a cancelled, rejected or no-show
booking costs nothing by itself. A fee for one of those is an extra charge.

Writers call lock() first, so two people working on one folio can't both take
the last payment or refund the same money twice.
"""

from __future__ import annotations

from decimal import Decimal

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import local_today
from app.models.models import Booking, FolioCharge, Payment, User
from app.services.pricing import if_leaving

ZERO = Decimal("0.00")
# The same statuses the reports count as revenue, plus requests not yet confirmed.
ROOM_CHARGED = frozenset({"pending", "confirmed", "checked_in", "checked_out", "completed"})


def room_charge(booking: Booking) -> Decimal:
    return Decimal(booking.total_price) if booking.status in ROOM_CHARGED else ZERO


async def lock(session: AsyncSession, booking_id: int) -> Booking | None:
    return (await session.execute(
        select(Booking).where(Booking.id == booking_id).with_for_update().execution_options(populate_existing=True)
    )).scalar_one_or_none()


async def extras(session: AsyncSession, booking_id: int) -> Decimal:
    return (await session.execute(
        select(func.coalesce(func.sum(FolioCharge.amount), 0))
        .where(FolioCharge.booking_id == booking_id, FolioCharge.voided_at.is_(None))
    )).scalar_one()


async def net_paid(session: AsyncSession, booking_id: int) -> Decimal:
    signed = case((Payment.kind == "refund", -Payment.amount), else_=Payment.amount)
    return (await session.execute(
        select(func.coalesce(func.sum(signed), 0)).where(Payment.booking_id == booking_id)
    )).scalar_one()


async def balance(session: AsyncSession, booking: Booking, *, room: Decimal | None = None) -> Decimal:
    """Still owed. `room` overrides the room charge, to ask "what if" before changing the booking."""
    charge = room_charge(booking) if room is None else room
    return charge + await extras(session, booking.id) - await net_paid(session, booking.id)


async def refundable(session: AsyncSession, payment: Payment) -> Decimal:
    given_back = (await session.execute(
        select(func.coalesce(func.sum(Payment.amount), 0)).where(Payment.refund_of == payment.id)
    )).scalar_one()
    return Decimal(payment.amount) - given_back


async def statement(session: AsyncSession, booking: Booking) -> dict:
    """The whole folio, oldest line first, in the shape of schemas.folio.Folio."""
    charges = (await session.execute(
        select(FolioCharge).where(FolioCharge.booking_id == booking.id).order_by(FolioCharge.id)
        .execution_options(populate_existing=True)
    )).scalars().all()
    payments = (await session.execute(
        select(Payment).where(Payment.booking_id == booking.id).order_by(Payment.id)
    )).scalars().all()
    staff_ids = {c.created_by for c in charges} | {c.voided_by for c in charges} | {p.created_by for p in payments}
    names = dict((await session.execute(
        select(User.id, User.full_name).where(User.id.in_(staff_ids - {None}))
    )).tuples().all())

    left = {p.id: Decimal(p.amount) for p in payments if p.kind == "payment"}
    for p in payments:
        if p.kind == "refund":
            left[p.refund_of] -= p.amount
    room = room_charge(booking)
    total = room + sum((c.amount for c in charges if c.voided_at is None), ZERO)
    paid = sum((p.amount for p in payments if p.kind == "payment"), ZERO)
    refunded = sum((p.amount for p in payments if p.kind == "refund"), ZERO)
    owed = total - paid + refunded
    leaving_today = None
    if booking.status == "checked_in":
        leaving, price = if_leaving(booking, await local_today(session))
        if leaving < booking.check_out:
            leaving_today = owed - room + price
    return {
        "booking_id": booking.id,
        "nights": (booking.check_out - booking.check_in).days,
        "room_charge": room,
        "charges": [{
            "id": c.id, "description": c.description, "amount": c.amount, "created_at": c.created_at,
            "created_by": names.get(c.created_by), "voided_at": c.voided_at,
            "voided_by": names.get(c.voided_by), "void_reason": c.void_reason,
        } for c in charges],
        "payments": [{
            "id": p.id, "kind": p.kind, "method": p.method, "amount": p.amount, "reference": p.reference,
            "note": p.note, "refund_of": p.refund_of, "refundable": left.get(p.id, ZERO),
            "created_at": p.created_at, "created_by": names.get(p.created_by),
        } for p in payments],
        "total_charges": total, "paid": paid, "refunded": refunded, "balance": owed,
        "balance_if_leaving_today": leaving_today,
    }
