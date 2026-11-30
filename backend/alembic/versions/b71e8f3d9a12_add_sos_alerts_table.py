"""add sos alerts table

Revision ID: b71e8f3d9a12
Revises: a91f6b2c7d40
Create Date: 2026-11-30

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b71e8f3d9a12"
down_revision: Union[str, None] = "a91f6b2c7d40"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "sos_alerts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("trip_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column(
            "status",
            sa.Enum("active", "resolved", "cancelled", name="sosstatus"),
            nullable=False,
            server_default="active",
        ),
        sa.Column("latitude", sa.Float(), nullable=True),
        sa.Column("longitude", sa.Float(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["trip_id"], ["trips.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_sos_alerts_id"), "sos_alerts", ["id"], unique=False)
    op.create_index(op.f("ix_sos_alerts_trip_id"), "sos_alerts", ["trip_id"], unique=False)
    op.create_index(op.f("ix_sos_alerts_user_id"), "sos_alerts", ["user_id"], unique=False)
    op.create_index(op.f("ix_sos_alerts_status"), "sos_alerts", ["status"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_sos_alerts_status"), table_name="sos_alerts")
    op.drop_index(op.f("ix_sos_alerts_user_id"), table_name="sos_alerts")
    op.drop_index(op.f("ix_sos_alerts_trip_id"), table_name="sos_alerts")
    op.drop_index(op.f("ix_sos_alerts_id"), table_name="sos_alerts")
    op.drop_table("sos_alerts")
