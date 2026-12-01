"""add private sos realtime channel and sos_alerts rls policies

Revision ID: c8d9e0f1a2b3
Revises: b7c8d9e0f1a2
Create Date: 2026-12-01 15:10:00.000000

1. Restricts Supabase Realtime private `sos-alerts:<trip_id>` broadcast channels
   (`realtime.messages`) to enrolled trip members verified via top-level
   `auth.jwt() ->> 'email'` (never mutable `user_metadata`).
2. Enables RLS on `public.sos_alerts` scoped to enrolled trip members and adds
   `public.sos_alerts` to `supabase_realtime` so access-controlled database
   change notifications still reach trip members if a sender broadcast fails.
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

    # Apply Supabase RLS and publication settings only when Supabase's auth.jwt()
    # and realtime schemas exist; plain PostgreSQL CI databases skip safely.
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
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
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
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
                    )
                );
            END IF;

            IF to_regclass('public.sos_alerts') IS NOT NULL
               AND to_regprocedure('auth.jwt()') IS NOT NULL THEN
                ALTER TABLE public.sos_alerts ENABLE ROW LEVEL SECURITY;

                DROP POLICY IF EXISTS "sos_alerts_members_select" ON public.sos_alerts;
                CREATE POLICY "sos_alerts_members_select"
                ON public.sos_alerts
                FOR SELECT
                TO authenticated
                USING (
                    EXISTS (
                        SELECT 1
                        FROM public.trip_members tm
                        JOIN public.users u ON u.id = tm.user_id
                        WHERE tm.trip_id = public.sos_alerts.trip_id
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
                    )
                );

                IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
                   AND NOT EXISTS (
                       SELECT 1
                       FROM pg_publication_tables
                       WHERE pubname = 'supabase_realtime'
                         AND schemaname = 'public'
                         AND tablename = 'sos_alerts'
                   ) THEN
                    ALTER PUBLICATION supabase_realtime ADD TABLE public.sos_alerts;
                END IF;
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

            IF to_regclass('public.sos_alerts') IS NOT NULL THEN
                IF EXISTS (
                    SELECT 1
                    FROM pg_publication_tables
                    WHERE pubname = 'supabase_realtime'
                      AND schemaname = 'public'
                      AND tablename = 'sos_alerts'
                ) THEN
                    ALTER PUBLICATION supabase_realtime DROP TABLE public.sos_alerts;
                END IF;

                DROP POLICY IF EXISTS "sos_alerts_members_select" ON public.sos_alerts;
                ALTER TABLE public.sos_alerts DISABLE ROW LEVEL SECURITY;
            END IF;
        END $$;
        """
    )
