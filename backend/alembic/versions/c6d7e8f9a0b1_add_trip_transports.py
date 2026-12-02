"""Store each transport endpoint's local date, time and IANA time zone."""

from alembic import op
import sqlalchemy as sa


revision = "c6d7e8f9a0b1"
down_revision = "b5c6d7e8f9a0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_transports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("category", sa.String(20), nullable=False),
        sa.Column("departure", sa.DateTime(timezone=False), nullable=False),
        sa.Column("departure_zone", sa.String(100), nullable=False),
        sa.Column("departure_place", sa.String(200)),
        sa.Column("arrival", sa.DateTime(timezone=False), nullable=False),
        sa.Column("arrival_zone", sa.String(100), nullable=False),
        sa.Column("arrival_place", sa.String(200)),
    )
    op.create_index("ix_trip_transports_trip_id", "trip_transports", ["trip_id"])


def downgrade() -> None:
    op.drop_table("trip_transports")
