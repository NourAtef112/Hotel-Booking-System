"""front desk: checked_in, checked_out, no_show booking statuses

Revision ID: b9c0d1e2f3a4
Revises: a8b9c0d1e2f3
Create Date: 2026-12-13

A checked-in guest occupies the room, so 'checked_in' joins the statuses the
no-overlap exclusion constraint protects. Checked-out and no-show bookings free
the room, like cancelled ones.
"""

from alembic import op

revision = "b9c0d1e2f3a4"
down_revision = "a8b9c0d1e2f3"
branch_labels = None
depends_on = None

NEW_STATUSES = ("checked_in", "checked_out", "no_show")


def _no_overlap(statuses: str) -> None:
    op.execute("ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_no_overlap")
    op.execute(
        "ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap "
        "EXCLUDE USING gist ("
        "  room_id WITH =,"
        "  daterange(check_in, check_out, '[)') WITH &&"
        f") WHERE (status IN ({statuses}))"
    )


def upgrade() -> None:
    # Enum values must be committed before they can be used.
    with op.get_context().autocommit_block():
        for value in NEW_STATUSES:
            op.execute(f"ALTER TYPE booking_status ADD VALUE IF NOT EXISTS '{value}'")
    _no_overlap("'pending', 'confirmed', 'checked_in'")


def downgrade() -> None:
    # Map to the closest older status; Postgres can't drop enum values, so the
    # new ones stay in the type (as 'completed' did in d5e6f7a8b9c0).
    op.execute("UPDATE bookings SET status = 'confirmed' WHERE status = 'checked_in'")
    op.execute("UPDATE bookings SET status = 'completed' WHERE status = 'checked_out'")
    op.execute("UPDATE bookings SET status = 'cancelled' WHERE status = 'no_show'")
    _no_overlap("'pending', 'confirmed'")
