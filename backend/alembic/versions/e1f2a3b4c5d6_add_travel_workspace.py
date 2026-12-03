"""Store account-private travel workspace data."""

import sqlalchemy as sa
from alembic import op

revision = "e1f2a3b4c5d6"
down_revision = "d0e1f2a3b4c5"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "travel_records",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year_key", sa.Integer(), nullable=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.UniqueConstraint("user_id", "year_key", name="uq_travel_records_user_year"),
    )
    op.create_index("ix_travel_records_user_id", "travel_records", ["user_id"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE public.travel_records ENABLE ROW LEVEL SECURITY")
        op.execute("REVOKE ALL ON TABLE public.travel_records FROM PUBLIC")
        op.execute("REVOKE ALL ON SEQUENCE public.travel_records_id_seq FROM PUBLIC")
        op.execute("""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                    REVOKE ALL ON TABLE public.travel_records FROM anon;
                    REVOKE ALL ON SEQUENCE public.travel_records_id_seq FROM anon;
                END IF;
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                    REVOKE ALL ON TABLE public.travel_records FROM authenticated;
                    REVOKE ALL ON SEQUENCE public.travel_records_id_seq FROM authenticated;
                END IF;
            END $$;
        """)


def downgrade():
    op.drop_table("travel_records")
