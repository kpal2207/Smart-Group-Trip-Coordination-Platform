"""Add typed timed activities to the existing day plan."""

from alembic import op
import sqlalchemy as sa

revision = "c2d3e4f5a6b7"
down_revision = "b1c2d3e4f5a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("itinerary_stops", sa.Column("kind", sa.String(12), nullable=False, server_default="stop"))
    op.add_column("itinerary_stops", sa.Column("route_details", sa.Text()))


def downgrade() -> None:
    with op.batch_alter_table("itinerary_stops") as batch:
        batch.drop_column("route_details")
        batch.drop_column("kind")
