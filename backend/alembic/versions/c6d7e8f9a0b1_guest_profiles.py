"""guest profiles: why a guest is marked do-not-rent

Revision ID: c6d7e8f9a0b1
Revises: b5c6d7e8f9a0
Create Date: 2026-12-31

guests.flags (e6f7a8b9c0d1) starts being used: "vip", "faculty", "do_not_rent".
A do-not-rent flag always comes with a reason, so the desk knows what to say.
"""

import sqlalchemy as sa
from alembic import op

revision = "c6d7e8f9a0b1"
down_revision = "b5c6d7e8f9a0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("guests", sa.Column("do_not_rent_reason", sa.String(length=300), nullable=True))
    op.create_check_constraint(
        "ck_guests_do_not_rent_reason", "guests", "NOT (flags ? 'do_not_rent') OR do_not_rent_reason IS NOT NULL")


def downgrade() -> None:
    op.drop_constraint("ck_guests_do_not_rent_reason", "guests", type_="check")
    op.drop_column("guests", "do_not_rent_reason")
