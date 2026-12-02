"""Link a trip's meeting point to its chosen itinerary stop."""

from alembic import op
import sqlalchemy as sa


revision = "a4b5c6d7e8f9"
down_revision = "f3a4b5c6d7e8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_next_stops",
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("stop_id", sa.Integer(), sa.ForeignKey("itinerary_stops.id", ondelete="CASCADE"), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("trip_next_stops")
