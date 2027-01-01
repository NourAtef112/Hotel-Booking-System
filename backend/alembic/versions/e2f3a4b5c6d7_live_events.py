"""live events: NOTIFY on every audit entry, per-user notification state

Revision ID: e2f3a4b5c6d7
Revises: d1e2f3a4b5c6
Create Date: 2026-12-14

Every audit_log insert sends pg_notify('admin_events', {id, action, entity,
entity_id, user_id}). Postgres delivers it only when the transaction commits,
so dashboards never hear about a change that was rolled back. Sign-ins are not
announced. The payload has ids only: listeners fetch what they may see.

The notification bell is a per-user view over audit_log (see
app/services/notifications.py); these tables only keep where each user has read
up to, cleared up to, and which single entries were dismissed.
"""

import sqlalchemy as sa
from alembic import op

revision = "e2f3a4b5c6d7"
down_revision = "d1e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "notification_state",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("seen_id", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("cleared_id", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "notification_dismissals",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("audit_id", sa.BigInteger(), sa.ForeignKey("audit_log.id", ondelete="CASCADE"), primary_key=True),
    )
    op.execute("""
        CREATE FUNCTION admin_event_notify() RETURNS trigger AS $$
        BEGIN
            IF NEW.action NOT LIKE 'auth.%' THEN
                PERFORM pg_notify('admin_events', json_build_object(
                    'id', NEW.id, 'action', NEW.action, 'entity', NEW.entity,
                    'entity_id', NEW.entity_id, 'user_id', NEW.user_id)::text);
            END IF;
            RETURN NULL;
        END
        $$ LANGUAGE plpgsql
    """)
    op.execute("""
        CREATE TRIGGER audit_log_notify AFTER INSERT ON audit_log
        FOR EACH ROW EXECUTE FUNCTION admin_event_notify()
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS audit_log_notify ON audit_log")
    op.execute("DROP FUNCTION IF EXISTS admin_event_notify()")
    op.drop_table("notification_dismissals")
    op.drop_table("notification_state")
