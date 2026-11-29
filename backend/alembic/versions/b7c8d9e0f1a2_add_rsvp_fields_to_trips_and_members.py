"""add rsvp fields to trips and trip_members

Revision ID: b7c8d9e0f1a2
Revises: a91f6b2c7d40
Create Date: 2026-11-29 19:00:00.000000

Sprint 3 — Trip Overview & RSVP
Adds:
  - trips.rsvp_deadline        (nullable DateTime)
  - trip_members.rsvp_status   (RSVPStatus enum, default 'pending', non-null)
  - trip_members.rsvp_updated_at (nullable DateTime)
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b7c8d9e0f1a2"
down_revision: Union[str, None] = "a91f6b2c7d40"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    rsvp_enum = sa.Enum("pending", "going", "maybe", "declined", name="rsvpstatus")
    if bind.dialect.name == "postgresql":
        rsvp_enum.create(bind, checkfirst=True)

    op.add_column("trips", sa.Column("rsvp_deadline", sa.DateTime(), nullable=True))
    op.add_column(
        "trip_members",
        sa.Column(
            "rsvp_status",
            rsvp_enum,
            nullable=False,
            server_default="pending",
        ),
    )
    op.add_column("trip_members", sa.Column("rsvp_updated_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("trip_members", "rsvp_updated_at")
    op.drop_column("trip_members", "rsvp_status")
    op.drop_column("trips", "rsvp_deadline")

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        sa.Enum(name="rsvpstatus").drop(bind, checkfirst=True)
