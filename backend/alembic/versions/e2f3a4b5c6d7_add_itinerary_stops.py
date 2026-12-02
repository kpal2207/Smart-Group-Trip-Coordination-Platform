"""Add trip itinerary stops.

Revision ID: e2f3a4b5c6d7
Revises: d1e2f3a4b5c6
"""

from alembic import op
import sqlalchemy as sa


revision = "e2f3a4b5c6d7"
down_revision = "d1e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "itinerary_stops",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("stop_date", sa.Date(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("local_time", sa.Time(timezone=False)),
        sa.Column("location", sa.String(200)),
        sa.Column("notes", sa.Text()),
        sa.UniqueConstraint("trip_id", "stop_date", "position", name="uq_itinerary_stop_position"),
        sa.CheckConstraint("position >= 0", name="ck_itinerary_stop_position"),
    )


def downgrade() -> None:
    op.drop_table("itinerary_stops")
