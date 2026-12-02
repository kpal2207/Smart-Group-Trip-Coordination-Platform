"""Bind each account to its Supabase Auth user id (JWT `sub`).

Revision ID: a8c3e1f5d7b9
Revises: b8c9d0e1f2a3

Accounts were matched by email alone. If email confirmation were ever
disabled in Supabase Auth, anyone could register a victim's address and be
mapped to the victim's account. Now the first Supabase sign-in records the
immutable Supabase user id in ``users.auth_subject``; afterwards only that
Supabase user can use the account (backend and Realtime policies alike).

Also removes the public EXECUTE grant from production's ``rls_auto_enable()``
event-trigger function if it exists (it is not created by these migrations).
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a8c3e1f5d7b9"
down_revision: Union[str, None] = "b8c9d0e1f2a3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

EMAIL_ONLY_LOOKUP = """
    SELECT u.id
    FROM public.users AS u
    WHERE NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
      AND lower(u.email) = lower(auth.jwt() ->> 'email')
    ORDER BY (u.email = auth.jwt() ->> 'email') DESC, u.id
    LIMIT 1
"""

SUBJECT_BOUND_LOOKUP = """
    SELECT u.id
    FROM public.users AS u
    WHERE (u.auth_subject IS NOT NULL AND u.auth_subject = NULLIF(auth.jwt() ->> 'sub', ''))
       OR (u.auth_subject IS NULL
           AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
           AND lower(u.email) = lower(auth.jwt() ->> 'email'))
    ORDER BY (u.auth_subject IS NOT NULL) DESC, (u.email = auth.jwt() ->> 'email') DESC, u.id
    LIMIT 1
"""


def _replace_lookup(body: str) -> None:
    op.execute(f"""
        DO $$
        BEGIN
            IF to_regprocedure('app_private.current_app_user_id()') IS NOT NULL THEN
                CREATE OR REPLACE FUNCTION app_private.current_app_user_id()
                RETURNS integer
                LANGUAGE sql STABLE SECURITY DEFINER
                SET search_path = ''
                AS $f${body}$f$;
            END IF;
        END $$;
    """)


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("auth_subject", sa.String(64), nullable=True))
        batch.create_unique_constraint("uq_users_auth_subject", ["auth_subject"])
    if op.get_bind().dialect.name != "postgresql":
        return
    _replace_lookup(SUBJECT_BOUND_LOOKUP)
    op.execute("""
        DO $$
        BEGIN
            IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
                REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC;
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM anon, authenticated;
                END IF;
            END IF;
        END $$;
    """)


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        _replace_lookup(EMAIL_ONLY_LOOKUP)
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint("uq_users_auth_subject", type_="unique")
        batch.drop_column("auth_subject")
