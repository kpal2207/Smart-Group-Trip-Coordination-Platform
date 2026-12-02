"""Add dated post-trip journal entries."""

from alembic import op
import sqlalchemy as sa

revision = "d3e4f5a6b7c8"
down_revision = "d7e8f9a0b1c2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_journal_entries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("photo_ids", sa.JSON(), nullable=False),
    )
    op.create_index("ix_trip_journal_entries_trip_id", "trip_journal_entries", ["trip_id"])

    # These records are available through the authenticated FastAPI routes only.
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_journal_entries ENABLE ROW LEVEL SECURITY")
        op.execute("REVOKE ALL PRIVILEGES ON TABLE trip_journal_entries FROM PUBLIC")
        op.execute("""
            DO $$
            DECLARE api_role text;
            BEGIN
                FOR api_role IN
                    SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated')
                LOOP
                    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE trip_journal_entries FROM %I', api_role);
                END LOOP;
            END;
            $$;
        """)


def downgrade() -> None:
    op.drop_table("trip_journal_entries")
