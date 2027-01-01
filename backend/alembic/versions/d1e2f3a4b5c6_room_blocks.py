"""room blocks: dated out-of-order / out-of-service periods

Revision ID: d1e2f3a4b5c6
Revises: c0d1e2f3a4b5
Create Date: 2026-12-14

A block takes a room off sale for [start_date, end_date) with a reason. Blocks
in one room can't overlap (room_blocks_no_overlap), and must end after they
start (ck_room_blocks_dates). Blocks vs bookings is checked by the app while it
holds the room row lock (see app/services/room_blocks.py).

rooms.availability (c0d1e2f3a4b5) stays as the "broken right now" switch.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d1e2f3a4b5c6"
down_revision = "c0d1e2f3a4b5"
branch_labels = None
depends_on = None

KIND = postgresql.ENUM("out_of_order", "out_of_service", name="room_block_kind", create_type=False)


def upgrade() -> None:
    postgresql.ENUM("out_of_order", "out_of_service", name="room_block_kind").create(op.get_bind(), checkfirst=True)
    op.create_table(
        "room_blocks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("room_id", sa.Integer(), sa.ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("kind", KIND, server_default="out_of_order", nullable=False),
        sa.Column("reason", sa.String(length=300), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_room_blocks_room_dates", "room_blocks", ["room_id", "start_date"])
    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.execute("ALTER TABLE room_blocks ADD CONSTRAINT ck_room_blocks_dates CHECK (end_date > start_date)")
    op.execute(
        "ALTER TABLE room_blocks ADD CONSTRAINT room_blocks_no_overlap "
        "EXCLUDE USING gist (room_id WITH =, daterange(start_date, end_date, '[)') WITH &&)"
    )


def downgrade() -> None:
    op.drop_index("ix_room_blocks_room_dates", table_name="room_blocks")
    op.drop_table("room_blocks")
    postgresql.ENUM(name="room_block_kind").drop(op.get_bind(), checkfirst=True)
