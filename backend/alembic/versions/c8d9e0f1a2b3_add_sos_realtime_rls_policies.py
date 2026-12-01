"""add private sos realtime channel rls policies

Revision ID: c8d9e0f1a2b3
Revises: b7c8d9e0f1a2
Create Date: 2026-12-01 15:10:00.000000

Restricts Supabase Realtime private `sos-alerts:<trip_id>` broadcast channels
to authenticated users who are enrolled members of the corresponding trip.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "c8d9e0f1a2b3"
down_revision: Union[str, None] = "b7c8d9e0f1a2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    # Apply policies only when running against a Supabase database that provides
    # realtime.messages and auth.jwt(). Plain PostgreSQL CI databases skip this safely.
    op.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('realtime.messages') IS NOT NULL
               AND to_regprocedure('auth.jwt()') IS NOT NULL THEN
                DROP POLICY IF EXISTS "sos_members_select_private_channel" ON realtime.messages;
                CREATE POLICY "sos_members_select_private_channel"
                ON realtime.messages
                FOR SELECT
                TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND EXISTS (
                        SELECT 1
                        FROM public.trip_members tm
                        JOIN public.users u ON u.id = tm.user_id
                        WHERE realtime.topic() = ('sos-alerts:' || tm.trip_id::text)
                          AND lower(u.email) = lower(
                              COALESCE(
                                  NULLIF(auth.jwt() ->> 'email', ''),
                                  NULLIF(auth.jwt() -> 'user_metadata' ->> 'email', '')
                              )
                          )
                    )
                );

                DROP POLICY IF EXISTS "sos_members_insert_private_channel" ON realtime.messages;
                CREATE POLICY "sos_members_insert_private_channel"
                ON realtime.messages
                FOR INSERT
                TO authenticated
                WITH CHECK (
                    realtime.messages.extension = 'broadcast'
                    AND EXISTS (
                        SELECT 1
                        FROM public.trip_members tm
                        JOIN public.users u ON u.id = tm.user_id
                        WHERE realtime.topic() = ('sos-alerts:' || tm.trip_id::text)
                          AND lower(u.email) = lower(
                              COALESCE(
                                  NULLIF(auth.jwt() ->> 'email', ''),
                                  NULLIF(auth.jwt() -> 'user_metadata' ->> 'email', '')
                              )
                          )
                    )
                );
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    op.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('realtime.messages') IS NOT NULL THEN
                DROP POLICY IF EXISTS "sos_members_select_private_channel" ON realtime.messages;
                DROP POLICY IF EXISTS "sos_members_insert_private_channel" ON realtime.messages;
            END IF;
        END $$;
        """
    )
