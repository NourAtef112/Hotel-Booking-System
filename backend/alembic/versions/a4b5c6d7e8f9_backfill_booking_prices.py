"""price the bookings that were stored as 0

Staff-made bookings used to be saved with total_price 0, so revenue figures
missed them. Each one gets nights × the room's current nightly rate, which is
what the dashboard already displayed for it.

Revision ID: a4b5c6d7e8f9
Revises: f3a4b5c6d7e8
Create Date: 2026-12-31
"""
from alembic import op

revision = "a4b5c6d7e8f9"
down_revision = "f3a4b5c6d7e8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        UPDATE bookings b
        SET total_price = (b.check_out - b.check_in) * r.price_per_night
        FROM rooms r
        WHERE r.id = b.room_id AND b.total_price = 0
    """)


def downgrade() -> None:
    pass  # the zeros carried no information
