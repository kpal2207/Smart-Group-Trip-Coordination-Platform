"""Add trip checklists, polls, and collaboration posts."""

from alembic import op
import sqlalchemy as sa

revision = "c9d0e1f2a3b4"
down_revision = "d1e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_checklist_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("assignee_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("due_date", sa.Date()),
        sa.Column("quantity", sa.Integer()),
        sa.Column("completed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_trip_checklist_items_trip_id", "trip_checklist_items", ["trip_id"])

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

    op.create_table(
        "trip_posts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("author_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("title", sa.String(200)),
        sa.Column("body", sa.Text()),
        sa.Column("url", sa.String(2083)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_trip_posts_trip_kind_id", "trip_posts", ["trip_id", "kind", "id"])


def downgrade() -> None:
    op.drop_index("ix_trip_posts_trip_kind_id", table_name="trip_posts")
    op.drop_table("trip_posts")
    op.drop_table("trip_poll_votes")
    op.drop_index("ix_trip_polls_trip_id", table_name="trip_polls")
    op.drop_table("trip_polls")
    op.drop_index("ix_trip_checklist_items_trip_id", table_name="trip_checklist_items")
    op.drop_table("trip_checklist_items")
