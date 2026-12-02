"""Server-attested Realtime: browsers receive, only the backend publishes.

Revision ID: a7b8c9d0e1f2
Revises: f6a7b8c9d0e1

Fixes two weaknesses of client-published broadcasts:

* Identity: any member could send a convoy ping claiming another member's
  user_id. Convoy pings, SOS signals and lifecycle events are now published by
  the backend with ``realtime.send()`` from the transaction that stores them,
  so browsers get SELECT (receive) policies only and no INSERT policies.
* Revocation: Realtime checks policies when a channel is joined, so a removed
  member's open subscription kept receiving. Live GPS now uses the topic
  ``convoy:<trip id>:<trips.realtime_epoch>``; removing a member increments the
  epoch and the backend publishes to the new topic, which the removed member
  can no longer join.

The demo convoy simulation keeps a separate member-writable channel,
``convoy-sim:<trip id>``, whose messages clients always label as simulated.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a7b8c9d0e1f2"
down_revision: Union[str, None] = "f6a7b8c9d0e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CLIENT_INSERT_POLICIES = (
    "sos_members_insert_private_channel",
    "convoy_members_insert_private_channel",
    "trip_lifecycle_host_insert_private_channel",
)


def upgrade() -> None:
    with op.batch_alter_table("trips") as batch:
        batch.add_column(sa.Column("realtime_epoch", sa.Integer(), nullable=False, server_default="1"))
        batch.create_check_constraint("ck_trips_realtime_epoch_positive", "realtime_epoch >= 1")

    if op.get_bind().dialect.name != "postgresql":
        return
    policies = ", ".join(f"'{name}'" for name in CLIENT_INSERT_POLICIES)
    op.execute(
        f"""
        DO $$
        DECLARE
            policy_name text;
        BEGIN
            IF to_regclass('realtime.messages') IS NULL
               OR to_regprocedure('realtime.topic()') IS NULL
               OR to_regprocedure('app_private.is_active_trip_member(integer)') IS NULL THEN
                RETURN;
            END IF;

            FOREACH policy_name IN ARRAY ARRAY[{policies}] LOOP
                EXECUTE format('DROP POLICY IF EXISTS %I ON realtime.messages', policy_name);
            END LOOP;

            -- convoy:<trip id>:<epoch>, only for the trip's current epoch.
            CREATE OR REPLACE FUNCTION app_private.current_convoy_trip_id()
            RETURNS integer
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT t.id
                FROM (SELECT regexp_match(realtime.topic(), '^convoy:([1-9][0-9]{{0,8}}):([1-9][0-9]{{0,8}})$') AS m) AS parsed
                JOIN public.trips t ON t.id = (parsed.m)[1]::integer AND t.realtime_epoch = (parsed.m)[2]::integer
            $f$;
            REVOKE ALL ON FUNCTION app_private.current_convoy_trip_id() FROM PUBLIC;
            GRANT EXECUTE ON FUNCTION app_private.current_convoy_trip_id() TO authenticated;

            DROP POLICY IF EXISTS "convoy_members_select_private_channel" ON realtime.messages;
            CREATE POLICY "convoy_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_active_trip_member(app_private.current_convoy_trip_id()))
                );

            -- Demo simulation: members of an active trip may broadcast; receivers
            -- treat every message on this channel as simulated.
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


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(
            """
            DO $$
            BEGIN
                IF to_regclass('realtime.messages') IS NULL
                   OR to_regprocedure('app_private.is_active_trip_member(integer)') IS NULL THEN
                    RETURN;
                END IF;
                DROP POLICY IF EXISTS "convoy_sim_members_select_private_channel" ON realtime.messages;
                DROP POLICY IF EXISTS "convoy_sim_members_insert_private_channel" ON realtime.messages;
                DROP POLICY IF EXISTS "convoy_members_select_private_channel" ON realtime.messages;
                DROP FUNCTION IF EXISTS app_private.current_convoy_trip_id();

                -- Revision e5f6a7b8c9d0 client-publish policies.
                CREATE POLICY "convoy_members_select_private_channel" ON realtime.messages
                    FOR SELECT TO authenticated
                    USING (realtime.messages.extension IN ('broadcast', 'presence')
                           AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy:'))));
                CREATE POLICY "convoy_members_insert_private_channel" ON realtime.messages
                    FOR INSERT TO authenticated
                    WITH CHECK (realtime.messages.extension IN ('broadcast', 'presence')
                                AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy:'))));
                CREATE POLICY "sos_members_insert_private_channel" ON realtime.messages
                    FOR INSERT TO authenticated
                    WITH CHECK (realtime.messages.extension = 'broadcast'
                                AND (SELECT app_private.is_trip_member(app_private.realtime_topic_trip_id('sos-alerts:'))));
                CREATE POLICY "trip_lifecycle_host_insert_private_channel" ON realtime.messages
                    FOR INSERT TO authenticated
                    WITH CHECK (realtime.messages.extension = 'broadcast'
                                AND (SELECT app_private.is_trip_host(app_private.realtime_topic_trip_id('trip-lifecycle:'))));
            END $$;
            """
        )
    with op.batch_alter_table("trips") as batch:
        batch.drop_constraint("ck_trips_realtime_epoch_positive", type_="check")
        batch.drop_column("realtime_epoch")
