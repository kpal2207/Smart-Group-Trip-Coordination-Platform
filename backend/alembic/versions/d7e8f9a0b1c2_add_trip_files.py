"""Store member-scoped trip documents."""

from alembic import op
import sqlalchemy as sa


revision = "d7e8f9a0b1c2"
down_revision = "c9d0e1f2a3b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_files",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.Integer(), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("uploaded_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("filename", sa.String(200), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("contents", sa.LargeBinary(), nullable=False),
        sa.Column("is_journal_photo", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_trip_files_trip_id", "trip_files", ["trip_id"])

    # These records are available through the authenticated FastAPI routes only.
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_files ENABLE ROW LEVEL SECURITY")
        op.execute("REVOKE ALL PRIVILEGES ON TABLE trip_files FROM PUBLIC")
        op.execute("""
            DO $$
            DECLARE api_role text;
            BEGIN
                FOR api_role IN
                    SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated')
                LOOP
                    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE trip_files FROM %I', api_role);
                END LOOP;
            END;
            $$;
        """)


def downgrade() -> None:
    op.drop_table("trip_files")
