"""add admin role and reporting indexes

Revision ID: d1e2f3a4b5c6
Revises: c8d9e0f1a2b3
Create Date: 2026-12-01 18:00:00.000000

Adds:
  - users.is_admin (BOOLEAN, NOT NULL, server_default=false)
  - Reporting indexes on trips, trip_members, sos_alerts, and expenses
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "d1e2f3a4b5c6"
down_revision: Union[str, None] = "c8d9e0f1a2b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(
            sa.Column(
                "is_admin",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            )
        )

    op.create_index("ix_trips_trip_status", "trips", ["trip_status"], unique=False)
    op.create_index("ix_trips_created_at", "trips", ["created_at"], unique=False)

    op.create_index(
        "ix_trip_members_trip_id_rsvp_status",
        "trip_members",
        ["trip_id", "rsvp_status"],
        unique=False,
    )

    op.create_index(
        "ix_sos_alerts_trip_id_status",
        "sos_alerts",
        ["trip_id", "status"],
        unique=False,
    )
    op.create_index(
        "ix_sos_alerts_created_at",
        "sos_alerts",
        ["created_at"],
        unique=False,
    )

    op.create_index(
        "ix_expenses_trip_id_status",
        "expenses",
        ["trip_id", "status"],
        unique=False,
    )
    op.create_index(
        "ix_expenses_currency",
        "expenses",
        ["currency"],
        unique=False,
    )
    op.create_index(
        "ix_expenses_created_at",
        "expenses",
        ["created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_expenses_created_at", table_name="expenses")
    op.drop_index("ix_expenses_currency", table_name="expenses")
    op.drop_index("ix_expenses_trip_id_status", table_name="expenses")

    op.drop_index("ix_sos_alerts_created_at", table_name="sos_alerts")
    op.drop_index("ix_sos_alerts_trip_id_status", table_name="sos_alerts")

    op.drop_index("ix_trip_members_trip_id_rsvp_status", table_name="trip_members")

    op.drop_index("ix_trips_created_at", table_name="trips")
    op.drop_index("ix_trips_trip_status", table_name="trips")

    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_column("is_admin")
