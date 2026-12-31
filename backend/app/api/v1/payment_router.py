"""
payment_router.py — HTTP layer for payment endpoints.
El service layer mesh shayef FastAPI. El router bass byit3amel ma3 HTTP.
"""

import logging
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.models import Payment
from app.schemas.payment import CheckoutRequest, CheckoutResponse, PaymobWebhookPayload
from app.services import audit_service as audit
from app.services import folio
from app.services.payment_service import paymob_service

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.post("/checkout", response_model=CheckoutResponse, status_code=200)
async def checkout(payload: CheckoutRequest):
    """
    el guest by-click 'Proceed to Payment' →
    el backend byi3mel intention ma3 Paymob →
    byirga3 el payment_url lel frontend 3ashan yi3mel iframe.
    El secret key mesh byit3adar yeshofha el browser 7aga.
    """
    try:
        return await paymob_service.create_intention(payload)
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "error_code": "PAYMENT_GATEWAY_ERROR",
                "message": "Paymob gateway returned an error",
                "details": {"paymob_response": exc.response.text},
            },
        )
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail={
                "error_code": "PAYMENT_GATEWAY_TIMEOUT",
                "message": "Paymob did not respond in time. Try again.",
            },
        )


@router.post("/webhook", status_code=200)
async def webhook(
    payload: PaymobWebhookPayload,
    request: Request,
    hmac_value: str = Query(alias="hmac"),
    session: AsyncSession = Depends(get_db),
):
    """
    PUBLIC endpoint — Paymob byet3amel POST hena ba3d el payment.
    Mesh protected bel JWT 3ashan Paymob mesh byet-login.
    Step 1: verify HMAC — law fail → 400, mesh ta3mel 7aga.
    Step 2: record the payment on the booking's folio, once per Paymob transaction.
    The booking's status is left alone: the housing office confirms bookings.
    Return 200 fast — Paymob retries on timeout.
    """
    # el HMAC el gatekeeper — mesh ta3mel 7aga law mish valid
    if not paymob_service.verify_hmac(payload, hmac_value):
        raise HTTPException(
            status_code=400,
            detail={
                "error_code": "HMAC_VERIFICATION_FAILED",
                "message": "Webhook signature invalid — rejected",
            },
        )

    # extract booking_id from the special_reference set during intention creation
    merchant_ref = str(payload.order.get("merchant_order_id") or "")
    booking_id_str = merchant_ref.replace("ejust-booking-", "")

    if not booking_id_str.isdigit():
        # mish booking beta3na — ignore silently
        return {"status": "ignored"}

    if not payload.success or payload.pending or payload.is_voided or payload.is_refunded:
        return {"status": "ok", "booking_id": booking_id_str, "recorded": False}
    if payload.currency != "EGP" or payload.amount_cents <= 0:
        log.warning("Paymob transaction %s not recorded: %s %s", payload.id, payload.amount_cents, payload.currency)
        return {"status": "ignored"}

    # The lock also makes repeated callbacks wait for each other.
    booking = await folio.lock(session, int(booking_id_str))
    if booking is None:
        log.warning("Paymob transaction %s is for unknown booking %s", payload.id, booking_id_str)
        return {"status": "ignored"}
    reference = str(payload.id)
    seen = (await session.execute(
        select(Payment.id).where(Payment.method == "paymob", Payment.kind == "payment", Payment.reference == reference)
    )).scalar_one_or_none()
    if seen is None:
        amount = Decimal(payload.amount_cents) / 100
        session.add(Payment(booking_id=booking.id, kind="payment", method="paymob", amount=amount, reference=reference))
        audit.record(session, actor_id=None, action="payment.create", entity="booking", entity_id=booking.id,
                     after={"amount": amount, "method": "paymob", "reference": reference}, request=request)
        await session.commit()

    return {"status": "ok", "booking_id": booking_id_str, "recorded": seen is None}
