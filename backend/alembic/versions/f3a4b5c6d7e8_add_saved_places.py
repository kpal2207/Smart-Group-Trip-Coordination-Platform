"""Add saved places and location snapshots on itinerary stops."""

from alembic import op
import sqlalchemy as sa


revision = "f3a4b5c6d7e8"
down_revision = "e2f3a4b5c6d7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "saved_places",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("location", sa.String(200)),
        sa.Column("category", sa.String(20), nullable=False),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
    )
    op.create_index("ix_saved_places_trip_id", "saved_places", ["trip_id"])
    with op.batch_alter_table("itinerary_stops") as batch:
        batch.add_column(sa.Column("saved_place_id", sa.Integer()))
        batch.add_column(sa.Column("latitude", sa.Float()))
        batch.add_column(sa.Column("longitude", sa.Float()))
        batch.create_foreign_key("fk_itinerary_saved_place", "saved_places", ["saved_place_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_itinerary_stops_saved_place_id", ["saved_place_id"])


def downgrade() -> None:
    with op.batch_alter_table("itinerary_stops") as batch:
        batch.drop_index("ix_itinerary_stops_saved_place_id")
        batch.drop_constraint("fk_itinerary_saved_place", type_="foreignkey")
        batch.drop_column("longitude")
        batch.drop_column("latitude")
        batch.drop_column("saved_place_id")
    op.drop_index("ix_saved_places_trip_id", table_name="saved_places")
    op.drop_table("saved_places")
