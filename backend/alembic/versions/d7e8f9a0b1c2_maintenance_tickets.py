"""maintenance tickets: what is broken, who fixes it, and the room block it needed

Revision ID: d7e8f9a0b1c2
Revises: c6d7e8f9a0b1
Create Date: 2026-12-31
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d7e8f9a0b1c2"
down_revision = "c6d7e8f9a0b1"
branch_labels = None
depends_on = None

PRIORITY = postgresql.ENUM("low", "normal", "high", "urgent", name="ticket_priority", create_type=False)
STATUS = postgresql.ENUM("open", "in_progress", "done", "cancelled", name="ticket_status", create_type=False)


def _user(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


def upgrade() -> None:
    PRIORITY.create(op.get_bind(), checkfirst=True)
    STATUS.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "maintenance_tickets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("room_id", sa.Integer(), sa.ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("details", sa.Text(), nullable=True),
        sa.Column("priority", PRIORITY, server_default="normal", nullable=False),
        sa.Column("status", STATUS, server_default="open", nullable=False),
        _user("assigned_to"),
        sa.Column("block_id", sa.Integer(), sa.ForeignKey("room_blocks.id", ondelete="SET NULL"), nullable=True),
        sa.Column("resolution", sa.String(length=500), nullable=True),
        _user("created_by"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        _user("completed_by"),
    )
    op.create_index("ix_maintenance_tickets_status", "maintenance_tickets", ["status"])
    op.create_index("ix_maintenance_tickets_room", "maintenance_tickets", ["room_id"])
    op.create_index("ix_maintenance_tickets_block", "maintenance_tickets", ["block_id"])


def downgrade() -> None:
    op.drop_table("maintenance_tickets")
    STATUS.drop(op.get_bind(), checkfirst=True)
    PRIORITY.drop(op.get_bind(), checkfirst=True)
