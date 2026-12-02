"""Secure every application table and authorize private Realtime channels.

Revision ID: e5f6a7b8c9d0
Revises: d3e4f5a6b7c8

Why
---
* The FastAPI backend owns every read and write and connects as the database
  owner, which bypasses RLS. Browsers talk to Supabase only for Auth and
  Realtime. No application table should therefore be reachable with the public
  ``anon`` key or a user's ``authenticated`` token through the Supabase Data API.
* Production happens to enable RLS through a dashboard-created event trigger
  (``ensure_rls``). That is not reproducible, and Supabase still grants
  ``anon``/``authenticated`` full table privileges by default. This migration
  makes the protection explicit: RLS on, API-role privileges revoked.
* Policies that look up ``users``/``trip_members`` as the ``authenticated`` role
  see no rows once those tables have RLS, so the original SOS Realtime policy
  denied legitimate members too. Membership checks now run in SECURITY DEFINER
  helpers in the non-exposed ``app_private`` schema.
* ``convoy:<trip_id>`` live GPS channels become private: only members of an
  active trip may receive or send broadcast/presence messages.

Only the PostgreSQL parts run on PostgreSQL; Supabase-specific objects
(roles, auth.jwt(), realtime.*) are guarded so plain PostgreSQL and SQLite skip
them safely.
"""

from typing import Sequence, Union

from alembic import op


revision: str = "e5f6a7b8c9d0"
down_revision: Union[str, None] = "d3e4f5a6b7c8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Every table created by the migrations up to this revision. A test fails when a
# model table is missing here, so new tables must be secured by a new migration.
APPLICATION_TABLES = (
    "alembic_version",
    "convoy_telemetry",
    "disputes",
    "expense_splits",
    "expenses",
    "itinerary_stops",
    "notifications",
    "saved_places",
    "settlements",
    "sos_alerts",
    "trip_bookings",
    "trip_checklist_items",
    "trip_files",
    "trip_journal_entries",
    "trip_members",
    "trip_next_stops",
    "trip_poll_votes",
    "trip_polls",
    "trip_posts",
    "trip_settlement_states",
    "trip_spending_caps",
    "trip_transports",
    "trips",
    "users",
)

# Tables whose rows clients receive through Supabase Realtime database changes.
# Realtime checks RLS as the subscriber, which also needs SELECT privilege.
REALTIME_READABLE_TABLES = ("sos_alerts", "notifications")

REALTIME_POLICIES = (
    "sos_members_select_private_channel",
    "sos_members_insert_private_channel",
    "convoy_members_select_private_channel",
    "convoy_members_insert_private_channel",
    "trip_lifecycle_members_select_private_channel",
    "trip_lifecycle_host_insert_private_channel",
)


def _array(names: Sequence[str]) -> str:
    return "ARRAY[" + ", ".join(f"'{name}'" for name in names) + "]"


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return

    # 1. RLS on every application table, and no Data API privileges for the
    #    public/user roles (the backend owns all access).
    op.execute(
        f"""
        DO $$
        DECLARE
            table_name text;
            has_api_roles boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
                                 AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
        BEGIN
            FOREACH table_name IN ARRAY {_array(APPLICATION_TABLES)} LOOP
                IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
                    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
                    IF has_api_roles THEN
                        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', table_name);
                    END IF;
                END IF;
            END LOOP;

            IF has_api_roles THEN
                REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
                FOREACH table_name IN ARRAY {_array(REALTIME_READABLE_TABLES)} LOOP
                    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
                        EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', table_name);
                    END IF;
                END LOOP;
            END IF;
        END $$;
        """
    )

    # 2. Supabase-only: identity and membership helpers for policies.
    op.execute(
        """
        DO $$
        BEGIN
            IF to_regprocedure('auth.jwt()') IS NULL
               OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                RETURN;
            END IF;

            CREATE SCHEMA IF NOT EXISTS app_private;
            REVOKE ALL ON SCHEMA app_private FROM PUBLIC;
            GRANT USAGE ON SCHEMA app_private TO authenticated;

            -- Maps the verified top-level JWT email (never user_metadata) to the
            -- application user, the same identity rule the backend uses.
            CREATE OR REPLACE FUNCTION app_private.current_app_user_id()
            RETURNS integer
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT u.id
                FROM public.users AS u
                WHERE NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                  AND lower(u.email) = lower(auth.jwt() ->> 'email')
                ORDER BY (u.email = auth.jwt() ->> 'email') DESC, u.id
                LIMIT 1
            $f$;

            CREATE OR REPLACE FUNCTION app_private.is_trip_member(p_trip_id integer)
            RETURNS boolean
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT p_trip_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM public.trip_members AS tm
                    WHERE tm.trip_id = p_trip_id
                      AND tm.user_id = app_private.current_app_user_id()
                )
            $f$;

            -- Mirrors app/trip_lifecycle.py: ended by the host, or past end_date (UTC).
            CREATE OR REPLACE FUNCTION app_private.is_active_trip_member(p_trip_id integer)
            RETURNS boolean
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT app_private.is_trip_member(p_trip_id) AND EXISTS (
                    SELECT 1 FROM public.trips AS t
                    WHERE t.id = p_trip_id
                      AND t.trip_status <> 'ended'
                      AND t.end_date >= (now() AT TIME ZONE 'utc')::date
                )
            $f$;

            CREATE OR REPLACE FUNCTION app_private.is_trip_host(p_trip_id integer)
            RETURNS boolean
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT p_trip_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM public.trips AS t
                    WHERE t.id = p_trip_id
                      AND t.host_id = app_private.current_app_user_id()
                )
            $f$;

            REVOKE ALL ON FUNCTION app_private.current_app_user_id() FROM PUBLIC;
            REVOKE ALL ON FUNCTION app_private.is_trip_member(integer) FROM PUBLIC;
            REVOKE ALL ON FUNCTION app_private.is_active_trip_member(integer) FROM PUBLIC;
            REVOKE ALL ON FUNCTION app_private.is_trip_host(integer) FROM PUBLIC;
            GRANT EXECUTE ON FUNCTION app_private.current_app_user_id() TO authenticated;
            GRANT EXECUTE ON FUNCTION app_private.is_trip_member(integer) TO authenticated;
            GRANT EXECUTE ON FUNCTION app_private.is_active_trip_member(integer) TO authenticated;
            GRANT EXECUTE ON FUNCTION app_private.is_trip_host(integer) TO authenticated;

            -- Row policies for the two Realtime-readable tables.
            DROP POLICY IF EXISTS "sos_alerts_members_select" ON public.sos_alerts;
            CREATE POLICY "sos_alerts_members_select" ON public.sos_alerts
                FOR SELECT TO authenticated
                USING ((SELECT app_private.is_trip_member(public.sos_alerts.trip_id)));

            DROP POLICY IF EXISTS "notifications_owner_select" ON public.notifications;
            CREATE POLICY "notifications_owner_select" ON public.notifications
                FOR SELECT TO authenticated
                USING (public.notifications.user_id = (SELECT app_private.current_app_user_id()));

            IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
               AND NOT EXISTS (
                   SELECT 1 FROM pg_publication_tables
                   WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
               ) THEN
                ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
            END IF;
        END $$;
        """
    )

    # 3. Supabase-only: private Realtime channel authorization.
    op.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('realtime.messages') IS NULL
               OR to_regprocedure('realtime.topic()') IS NULL
               OR to_regprocedure('app_private.is_trip_member(integer)') IS NULL THEN
                RETURN;
            END IF;

            -- Returns the trip id for an exact '<prefix><digits>' topic, else NULL.
            CREATE OR REPLACE FUNCTION app_private.realtime_topic_trip_id(p_prefix text)
            RETURNS integer
            LANGUAGE sql STABLE SECURITY DEFINER
            SET search_path = ''
            AS $f$
                SELECT CASE
                    WHEN left(topic, length(p_prefix)) = p_prefix
                     AND substr(topic, length(p_prefix) + 1) ~ '^[1-9][0-9]{0,8}$'
                    THEN substr(topic, length(p_prefix) + 1)::integer
                END
                FROM (SELECT realtime.topic() AS topic) AS current_topic
            $f$;
            REVOKE ALL ON FUNCTION app_private.realtime_topic_trip_id(text) FROM PUBLIC;
            GRANT EXECUTE ON FUNCTION app_private.realtime_topic_trip_id(text) TO authenticated;

            -- SOS: enrolled members (unchanged rule, now evaluated with RLS-safe helpers).
            DROP POLICY IF EXISTS "sos_members_select_private_channel" ON realtime.messages;
            CREATE POLICY "sos_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_trip_member(app_private.realtime_topic_trip_id('sos-alerts:')))
                );
            DROP POLICY IF EXISTS "sos_members_insert_private_channel" ON realtime.messages;
            CREATE POLICY "sos_members_insert_private_channel" ON realtime.messages
                FOR INSERT TO authenticated
                WITH CHECK (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_trip_member(app_private.realtime_topic_trip_id('sos-alerts:')))
                );

            -- Live convoy GPS: members of an active trip, broadcast and presence.
            DROP POLICY IF EXISTS "convoy_members_select_private_channel" ON realtime.messages;
            CREATE POLICY "convoy_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension IN ('broadcast', 'presence')
                    AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy:')))
                );
            DROP POLICY IF EXISTS "convoy_members_insert_private_channel" ON realtime.messages;
            CREATE POLICY "convoy_members_insert_private_channel" ON realtime.messages
                FOR INSERT TO authenticated
                WITH CHECK (
                    realtime.messages.extension IN ('broadcast', 'presence')
                    AND (SELECT app_private.is_active_trip_member(app_private.realtime_topic_trip_id('convoy:')))
                );

            -- Trip lifecycle refresh signal: members listen, only the host announces.
            DROP POLICY IF EXISTS "trip_lifecycle_members_select_private_channel" ON realtime.messages;
            CREATE POLICY "trip_lifecycle_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_trip_member(app_private.realtime_topic_trip_id('trip-lifecycle:')))
                );
            DROP POLICY IF EXISTS "trip_lifecycle_host_insert_private_channel" ON realtime.messages;
            CREATE POLICY "trip_lifecycle_host_insert_private_channel" ON realtime.messages
                FOR INSERT TO authenticated
                WITH CHECK (
                    realtime.messages.extension = 'broadcast'
                    AND (SELECT app_private.is_trip_host(app_private.realtime_topic_trip_id('trip-lifecycle:')))
                );
        END $$;
        """
    )


def downgrade() -> None:
    # Restores the previous policy set. RLS stays enabled and API-role privileges
    # stay revoked on purpose: re-granting them would re-open the Data API.
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute(
        f"""
        DO $$
        DECLARE
            policy_name text;
        BEGIN
            IF to_regclass('realtime.messages') IS NOT NULL THEN
                FOREACH policy_name IN ARRAY {_array(REALTIME_POLICIES)} LOOP
                    EXECUTE format('DROP POLICY IF EXISTS %I ON realtime.messages', policy_name);
                END LOOP;
            END IF;
            IF to_regclass('public.notifications') IS NOT NULL THEN
                DROP POLICY IF EXISTS "notifications_owner_select" ON public.notifications;
            END IF;
            IF to_regclass('public.sos_alerts') IS NOT NULL THEN
                DROP POLICY IF EXISTS "sos_alerts_members_select" ON public.sos_alerts;
            END IF;

            DROP SCHEMA IF EXISTS app_private CASCADE;

            -- Previous (revision c8d9e0f1a2b3) SOS policies.
            IF to_regclass('realtime.messages') IS NOT NULL AND to_regprocedure('auth.jwt()') IS NOT NULL THEN
                CREATE POLICY "sos_members_select_private_channel" ON realtime.messages
                FOR SELECT TO authenticated
                USING (
                    realtime.messages.extension = 'broadcast'
                    AND EXISTS (
                        SELECT 1 FROM public.trip_members tm JOIN public.users u ON u.id = tm.user_id
                        WHERE realtime.topic() = ('sos-alerts:' || tm.trip_id::text)
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
                    )
                );
                CREATE POLICY "sos_members_insert_private_channel" ON realtime.messages
                FOR INSERT TO authenticated
                WITH CHECK (
                    realtime.messages.extension = 'broadcast'
                    AND EXISTS (
                        SELECT 1 FROM public.trip_members tm JOIN public.users u ON u.id = tm.user_id
                        WHERE realtime.topic() = ('sos-alerts:' || tm.trip_id::text)
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
                    )
                );
            END IF;
            IF to_regclass('public.sos_alerts') IS NOT NULL AND to_regprocedure('auth.jwt()') IS NOT NULL THEN
                CREATE POLICY "sos_alerts_members_select" ON public.sos_alerts
                FOR SELECT TO authenticated
                USING (
                    EXISTS (
                        SELECT 1 FROM public.trip_members tm JOIN public.users u ON u.id = tm.user_id
                        WHERE tm.trip_id = public.sos_alerts.trip_id
                          AND NULLIF(auth.jwt() ->> 'email', '') IS NOT NULL
                          AND lower(u.email) = lower(auth.jwt() ->> 'email')
                    )
                );
            END IF;
        END $$;
        """
    )
