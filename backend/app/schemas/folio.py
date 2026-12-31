"""Request and response bodies for a booking's folio (/api/admin/bookings/{id}/folio)."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

PaymentMethod = Literal["cash", "bank_transfer", "paymob"]
Amount = Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=10, decimal_places=2)]
# Made up by the dashboard for each form, so sending the same form twice counts once.
RequestId = Annotated[str, StringConstraints(min_length=8, max_length=36)]


def _text(max_length: int, min_length: int = 0):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=min_length, max_length=max_length)]


class ChargeCreate(BaseModel):
    description: _text(200, 1)
    amount: Amount
    request_id: RequestId | None = None


class ChargeVoid(BaseModel):
    reason: _text(300, 3)


class PaymentCreate(BaseModel):
    amount: Amount
    method: PaymentMethod
    reference: _text(100) | None = None
    note: _text(300) | None = None
    request_id: RequestId | None = None

    @model_validator(mode="after")
    def _needs_reference(self):
        # Without it a transfer or card payment can't be matched to the bank or Paymob later.
        if self.method != "cash" and not self.reference:
            raise ValueError("Enter the transaction reference for this payment.")
        return self


class RefundCreate(BaseModel):
    amount: Amount
    method: PaymentMethod
    reason: _text(300, 3)
    reference: _text(100) | None = None
    request_id: RequestId | None = None


class ChargeLine(BaseModel):
    id: int
    description: str
    amount: float
    created_at: datetime
    created_by: str | None
    voided_at: datetime | None
    voided_by: str | None
    void_reason: str | None


class PaymentLine(BaseModel):
    id: int
    kind: Literal["payment", "refund"]
    method: PaymentMethod
    amount: float
    reference: str | None
    note: str | None
    refund_of: int | None
    refundable: float          # what is left of a payment to give back; 0 for refunds
    created_at: datetime
    created_by: str | None     # None: paid online by the guest


class Folio(BaseModel):
    booking_id: int
    nights: int
    room_charge: float
    charges: list[ChargeLine]
    payments: list[PaymentLine]
    total_charges: float
    paid: float
    refunded: float
    balance: float             # below zero: money to give back
    balance_if_leaving_today: float | None   # set while a checked-in guest could still leave early
