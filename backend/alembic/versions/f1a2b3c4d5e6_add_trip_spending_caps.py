"""Add optional per-trip spending caps, grouped by currency."""

from alembic import op
import sqlalchemy as sa


revision = "f1a2b3c4d5e6"
down_revision = "d3e4f5a6b7c8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_spending_caps",
        sa.Column("trip_id", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("amount", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.ForeignKeyConstraint(["trip_id"], ["trips.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("trip_id", "currency"),
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_spending_caps ENABLE ROW LEVEL SECURITY")
        op.execute("REVOKE ALL PRIVILEGES ON TABLE trip_spending_caps FROM PUBLIC")
        op.execute("""
            DO $$
            DECLARE api_role text;
            BEGIN
                FOR api_role IN
                    SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated')
                LOOP
                    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE trip_spending_caps FROM %I', api_role);
                END LOOP;
            END;
            $$;
        """)


def downgrade() -> None:
    op.drop_table("trip_spending_caps")
