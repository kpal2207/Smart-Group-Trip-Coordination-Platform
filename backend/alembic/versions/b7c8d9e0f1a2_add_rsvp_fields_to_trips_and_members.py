"""add rsvp fields to trip_members

Revision ID: b7c8d9e0f1a2
Revises: b3e8c1f9d2a0
Create Date: 2026-11-29 19:00:00.000000

Sprint 3 — Trip Overview & RSVP
Adds:
  - trip_members.rsvp_status     (RSVPStatus enum, default 'pending', non-null)
  - trip_members.rsvp_updated_at (nullable TIMESTAMPTZ)
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b7c8d9e0f1a2"
down_revision: Union[str, None] = "b3e8c1f9d2a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    rsvp_enum = sa.Enum("pending", "going", "maybe", "declined", name="rsvpstatus")
    if bind.dialect.name == "postgresql":
        rsvp_enum.create(bind, checkfirst=True)

    op.add_column(
        "trip_members",
        sa.Column(
            "rsvp_status",
            rsvp_enum,
            nullable=False,
            server_default="pending",
        ),
    )
    op.add_column(
        "trip_members",
        sa.Column("rsvp_updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("trip_members", "rsvp_updated_at")
    op.drop_column("trip_members", "rsvp_status")

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        sa.Enum(name="rsvpstatus").drop(bind, checkfirst=True)
