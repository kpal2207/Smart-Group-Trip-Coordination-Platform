"""add meeting point rsvp and status to trips

Revision ID: b3e8c1f9d2a0
Revises: b71e8f3d9a12
Create Date: 2026-11-29 21:00:00.000000

Sprint 3 — Meeting point, RSVP deadline, and Trip lifecycle status
Adds:
  - trips.meeting_point_name (VARCHAR(200), nullable=True)
  - trips.meeting_point_lat  (NUMERIC(10, 8), nullable=True, check: -90 <= lat <= 90)
  - trips.meeting_point_lng  (NUMERIC(11, 8), nullable=True, check: -180 <= lng <= 180)
  - trips.rsvp_deadline      (TIMESTAMPTZ, nullable=True)
  - trips.trip_status        (VARCHAR(20), nullable=False, server_default='active', check: active/ended)
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b3e8c1f9d2a0"
down_revision: Union[str, None] = "b71e8f3d9a12"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("trips") as batch_op:
        batch_op.add_column(
            sa.Column("meeting_point_name", sa.String(length=200), nullable=True)
        )
        batch_op.add_column(
            sa.Column(
                "meeting_point_lat", sa.Numeric(precision=10, scale=8), nullable=True
            )
        )
        batch_op.add_column(
            sa.Column(
                "meeting_point_lng", sa.Numeric(precision=11, scale=8), nullable=True
            )
        )
        batch_op.add_column(
            sa.Column("rsvp_deadline", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column(
                "trip_status",
                sa.String(length=20),
                server_default=sa.text("'active'"),
                nullable=False,
            )
        )
        batch_op.create_check_constraint(
            "ck_trips_meeting_point_latitude_range",
            "meeting_point_lat IS NULL OR (meeting_point_lat >= -90 AND meeting_point_lat <= 90)",
        )
        batch_op.create_check_constraint(
            "ck_trips_meeting_point_longitude_range",
            "meeting_point_lng IS NULL OR (meeting_point_lng >= -180 AND meeting_point_lng <= 180)",
        )
        batch_op.create_check_constraint(
            "ck_trips_status_valid",
            "trip_status IN ('active', 'ended')",
        )


def downgrade() -> None:
    with op.batch_alter_table("trips") as batch_op:
        batch_op.drop_constraint("ck_trips_status_valid", type_="check")
        batch_op.drop_constraint(
            "ck_trips_meeting_point_longitude_range", type_="check"
        )
        batch_op.drop_constraint(
            "ck_trips_meeting_point_latitude_range", type_="check"
        )
        batch_op.drop_column("trip_status")
        batch_op.drop_column("rsvp_deadline")
        batch_op.drop_column("meeting_point_lng")
        batch_op.drop_column("meeting_point_lat")
        batch_op.drop_column("meeting_point_name")
