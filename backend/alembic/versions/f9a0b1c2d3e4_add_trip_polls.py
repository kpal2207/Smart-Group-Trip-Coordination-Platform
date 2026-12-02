"""Add shared trip polls and one effective vote per account."""

from alembic import op
import sqlalchemy as sa

revision = "f9a0b1c2d3e4"
down_revision = "e8f9a0b1c2d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_polls",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("question", sa.String(200), nullable=False),
        sa.Column("options", sa.JSON(), nullable=False),
        sa.Column("closed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_trip_polls_trip_id", "trip_polls", ["trip_id"])
    op.create_table(
        "trip_poll_votes",
        sa.Column("poll_id", sa.Integer(), sa.ForeignKey("trip_polls.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("option_index", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("trip_poll_votes")
    op.drop_table("trip_polls")
