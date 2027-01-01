"""
pricing.py — What a booking costs. Kept on bookings.total_price.

New booking: nights × the room's nightly rate. A later change of dates keeps
the nightly rate the guest booked at, so raising a room's price never touches
existing stays; moving to another room takes that room's rate.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def stay_price(rate: Decimal | float, check_in: date, check_out: date) -> Decimal:
    return (Decimal(str(rate)) * (check_out - check_in).days).quantize(CENT, ROUND_HALF_UP)


def if_leaving(booking, day: date) -> tuple[date, Decimal]:
    """(departure, price) if the guest checks out on `day`: only nights stayed are charged, at least one."""
    if day >= booking.check_out:
        return booking.check_out, Decimal(booking.total_price)
    leaving = max(day, booking.check_in + timedelta(days=1))
    return leaving, price_for_dates(booking, booking.check_in, leaving)


def price_for_dates(booking, check_in: date, check_out: date) -> Decimal:
    """The booking's price if it ran [check_in, check_out) at the rate it was booked at."""
    booked = (booking.check_out - booking.check_in).days
    nights = (check_out - check_in).days
    return (Decimal(booking.total_price) * nights / booked).quantize(CENT, ROUND_HALF_UP)
