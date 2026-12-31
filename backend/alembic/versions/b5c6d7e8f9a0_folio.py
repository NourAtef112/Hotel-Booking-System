"""folio: extra charges and payments per booking

Revision ID: b5c6d7e8f9a0
Revises: a4b5c6d7e8f9
Create Date: 2026-12-31

The room charge is not stored here: it is bookings.total_price, which already
follows date changes and early departures. These tables hold what comes on top
(folio_charges) and the money that moved (payments, including refunds).

Rows are never deleted: a wrong charge is voided, a payment is refunded.
Bookings with money on them can't be deleted (RESTRICT).
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "b5c6d7e8f9a0"
down_revision = "a4b5c6d7e8f9"
branch_labels = None
depends_on = None

KIND = postgresql.ENUM("payment", "refund", name="payment_kind", create_type=False)
METHOD = postgresql.ENUM("cash", "bank_transfer", "paymob", name="payment_method", create_type=False)


def _staff(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


def upgrade() -> None:
    bind = op.get_bind()
    postgresql.ENUM("payment", "refund", name="payment_kind").create(bind, checkfirst=True)
    postgresql.ENUM("cash", "bank_transfer", "paymob", name="payment_method").create(bind, checkfirst=True)

    op.create_table(
        "folio_charges",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("booking_id", sa.Integer(), sa.ForeignKey("bookings.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("description", sa.String(length=200), nullable=False),
        sa.Column("amount", sa.Numeric(10, 2), nullable=False),
        sa.Column("request_id", sa.String(length=36), nullable=True),
        _staff("created_by"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        _staff("voided_by"),
        sa.Column("void_reason", sa.String(length=300), nullable=True),
        sa.CheckConstraint("amount > 0", name="ck_folio_charges_amount"),
    )
    op.create_index("ix_folio_charges_booking", "folio_charges", ["booking_id"])
    op.create_index("uq_folio_charges_request", "folio_charges", ["request_id"], unique=True)

    op.create_table(
        "payments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("booking_id", sa.Integer(), sa.ForeignKey("bookings.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("kind", KIND, server_default="payment", nullable=False),
        sa.Column("method", METHOD, nullable=False),
        sa.Column("amount", sa.Numeric(10, 2), nullable=False),
        sa.Column("reference", sa.String(length=100), nullable=True),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("refund_of", sa.Integer(), sa.ForeignKey("payments.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("request_id", sa.String(length=36), nullable=True),
        _staff("created_by"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_payments_amount"),
        sa.CheckConstraint("(kind = 'refund') = (refund_of IS NOT NULL)", name="ck_payments_refund_of"),
    )
    op.create_index("ix_payments_booking", "payments", ["booking_id"])
    op.create_index("ix_payments_created_at", "payments", ["created_at"])
    op.create_index("uq_payments_request", "payments", ["request_id"], unique=True)
    # One Paymob transaction pays once, however often Paymob repeats the callback.
    op.create_index("uq_payments_paymob_reference", "payments", ["reference"], unique=True,
                    postgresql_where=sa.text("method = 'paymob' AND kind = 'payment'"))


def downgrade() -> None:
    op.drop_table("payments")
    op.drop_table("folio_charges")
    postgresql.ENUM(name="payment_method").drop(op.get_bind(), checkfirst=True)
    postgresql.ENUM(name="payment_kind").drop(op.get_bind(), checkfirst=True)
