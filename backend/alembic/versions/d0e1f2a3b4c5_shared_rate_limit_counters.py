"""Shared rate-limit counters so limits hold across workers and instances.

Revision ID: d0e1f2a3b4c5
Revises: c9d0e1f2a3b4

Same access strategy as every application table: RLS enabled and no Data API
privileges; only the backend (database owner) reads or writes counters.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d0e1f2a3b4c5"
down_revision: Union[str, None] = "c9d0e1f2a3b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "rate_limit_counters",
        sa.Column("scope", sa.String(32), nullable=False),
        sa.Column("subject", sa.String(64), nullable=False),
        sa.Column("window_start", sa.BigInteger(), nullable=False),
        sa.Column("hits", sa.Integer(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("scope", "subject", "window_start", name="pk_rate_limit_counters"),
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY")
        op.execute("""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
                   AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                    REVOKE ALL ON TABLE public.rate_limit_counters FROM anon, authenticated;
                END IF;
            END $$;
        """)


def downgrade() -> None:
    op.drop_table("rate_limit_counters")
