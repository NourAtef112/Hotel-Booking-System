"""housekeeping: room cleaning status, availability, housekeeping tasks

Revision ID: c0d1e2f3a4b5
Revises: b9c0d1e2f3a4
Create Date: 2026-12-13

rooms.hk_status       clean | dirty | inspected | pickup
rooms.availability    in_service | out_of_order | out_of_service (+ reason)
housekeeping_tasks    departure / stayover cleans (created automatically),
                      pickup / inspection (created by staff)

Occupancy (vacant / occupied) is not stored: a room is occupied while a booking
in it is checked in.

The legacy rooms.status column (available | booked | maintenance) is left as it
is for the guest site; rooms marked 'maintenance' start out of order.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c0d1e2f3a4b5"
down_revision = "b9c0d1e2f3a4"
branch_labels = None
depends_on = None

# Types are created/dropped explicitly; columns refer to them without re-creating.
def _enum(name: str, *values: str) -> postgresql.ENUM:
    return postgresql.ENUM(*values, name=name, create_type=False)


HK_STATUS = _enum("room_hk_status", "clean", "dirty", "inspected", "pickup")
AVAILABILITY = _enum("room_availability", "in_service", "out_of_order", "out_of_service")
TASK_KIND = _enum("hk_task_kind", "departure", "stayover", "pickup", "inspection")
TASK_STATUS = _enum("hk_task_status", "open", "in_progress", "done", "cancelled")


def upgrade() -> None:
    bind = op.get_bind()
    for e in (HK_STATUS, AVAILABILITY, TASK_KIND, TASK_STATUS):
        postgresql.ENUM(*e.enums, name=e.name).create(bind, checkfirst=True)

    op.add_column("rooms", sa.Column("hk_status", HK_STATUS, server_default="clean", nullable=False))
    op.add_column("rooms", sa.Column("availability", AVAILABILITY, server_default="in_service", nullable=False))
    op.add_column("rooms", sa.Column("availability_reason", sa.String(length=300), nullable=True))
    op.add_column("rooms", sa.Column("hk_updated_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "rooms",
        sa.Column("hk_updated_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.execute(
        "UPDATE rooms SET availability = 'out_of_order', availability_reason = 'Under maintenance' "
        "WHERE status = 'maintenance'"
    )

    op.create_table(
        "housekeeping_tasks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("room_id", sa.Integer(), sa.ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False),
        sa.Column("booking_id", sa.Integer(), sa.ForeignKey("bookings.id", ondelete="SET NULL"), nullable=True),
        sa.Column("kind", TASK_KIND, nullable=False),
        sa.Column("status", TASK_STATUS, server_default="open", nullable=False),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("assigned_to", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_hk_tasks_due_status", "housekeeping_tasks", ["due_date", "status"])
    op.create_index("ix_hk_tasks_room", "housekeeping_tasks", ["room_id"])
    # One automatic clean of each kind per room per day: makes the daily run
    # and repeated check-outs safe to repeat.
    op.create_index(
        "uq_hk_tasks_auto", "housekeeping_tasks", ["room_id", "due_date", "kind"], unique=True,
        postgresql_where=sa.text("kind IN ('departure', 'stayover')"),
    )


def downgrade() -> None:
    op.drop_index("uq_hk_tasks_auto", table_name="housekeeping_tasks")
    op.drop_index("ix_hk_tasks_room", table_name="housekeeping_tasks")
    op.drop_index("ix_hk_tasks_due_status", table_name="housekeeping_tasks")
    op.drop_table("housekeeping_tasks")
    for col in ("hk_updated_by", "hk_updated_at", "availability_reason", "availability", "hk_status"):
        op.drop_column("rooms", col)
    bind = op.get_bind()
    for e in (TASK_STATUS, TASK_KIND, AVAILABILITY, HK_STATUS):
        postgresql.ENUM(*e.enums, name=e.name).drop(bind, checkfirst=True)
