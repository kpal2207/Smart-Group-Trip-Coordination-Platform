"""Close the member-writable convoy simulation Realtime channel.

Revision ID: b9c0d1e2f3a4
Revises: d0e1f2a3b4c5

The highway simulation is a development tool. It used a member-writable
private channel, ``convoy-sim:<trip id>``, so any member of an active trip
could broadcast synthetic vehicles to every other member, including in
production, by calling Supabase Realtime directly. Hiding the button in
production builds does not remove that ability.

The simulation now runs only inside the browser that started it and never
uses Realtime, so both policies are dropped. With no SELECT or INSERT policy,
Realtime refuses to let anyone join or send on the topic. Live GPS stays on
the receive-only, server-published ``convoy:<trip id>:<epoch>`` channel.

Supabase-only SQL, guarded so it is skipped on SQLite and on plain
PostgreSQL without the ``realtime`` schema.
"""

from typing import Sequence, Union

from alembic import op


revision: str = "b9c0d1e2f3a4"
down_revision: Union[str, None] = "d0e1f2a3b4c5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('realtime.messages') IS NULL THEN
                RETURN;
            END IF;
            DROP POLICY IF EXISTS "convoy_sim_members_select_private_channel" ON realtime.messages;
            DROP POLICY IF EXISTS "convoy_sim_members_insert_private_channel" ON realtime.messages;
        END $$;
        """
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('realtime.messages') IS NULL
               OR to_regprocedure('app_private.is_active_trip_member(integer)') IS NULL
               OR to_regprocedure('app_private.realtime_topic_trip_id(text)') IS NULL THEN
                RETURN;
            END IF;
            DROP POLICY IF EXISTS "convoy_sim_members_select_private_channel" ON realtime.messages;
            CREATE POLICY "convoy_sim_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy-sim:')))
                );
            DROP POLICY IF EXISTS "convoy_sim_members_insert_private_channel" ON realtime.messages;
            CREATE POLICY "convoy_sim_members_insert_private_channel" ON realtime.messages
                FOR INSERT TO authenticated
                WITH CHECK (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy-sim:')))
                );
        END $$;
        """
    )
