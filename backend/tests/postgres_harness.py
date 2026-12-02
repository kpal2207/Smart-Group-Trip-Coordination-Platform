"""Disposable PostgreSQL harness for database-security tests.

These tests need a real PostgreSQL server (RLS, roles and policies do not exist
in SQLite). They run only when CONVOYSYNC_TEST_POSTGRES_ADMIN_URL points at a
server on this machine, for example a throwaway cluster or a CI service
container. The harness:

* refuses any non-local host, so it can never reach Supabase or production;
* creates its own uniquely named database and drops it afterwards, so it never
  reads or writes an existing database;
* installs minimal stand-ins for the Supabase objects our migrations and
  policies depend on (roles, auth.jwt(), realtime.messages, realtime.topic(),
  storage.buckets, the supabase_realtime publication and Supabase's default
  table grants). It deliberately does NOT install the production-only
  `ensure_rls` event trigger, so the tests prove the migrations alone secure
  the schema.

Behaviour of the real Supabase Realtime/Storage services still needs to be
verified against a real (non-production) Supabase project.
"""

from __future__ import annotations

import json
import os
import uuid
from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, URL, make_url

ADMIN_URL_ENV = "CONVOYSYNC_TEST_POSTGRES_ADMIN_URL"
DATABASE_PREFIX = "convoysync_sec_test_"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
BACKEND_DIR = Path(__file__).resolve().parent.parent


def admin_url_from_env() -> URL | None:
    raw = os.environ.get(ADMIN_URL_ENV, "").strip()
    return make_url(raw) if raw else None


def assert_disposable_target(url: URL) -> None:
    """Allow only PostgreSQL on this machine (TCP loopback or a Unix socket)."""
    if not url.drivername.startswith("postgresql"):
        raise RuntimeError("Security tests need a PostgreSQL URL.")
    socket_dir = url.query.get("host")
    if url.host in (None, "") and socket_dir:
        if not str(socket_dir).startswith("/"):
            raise RuntimeError("Unix-socket host must be an absolute path.")
        return
    if url.host not in LOCAL_HOSTS:
        raise RuntimeError(
            f"Refusing to run database-security tests against non-local host {url.host!r}."
        )


SUPABASE_STUB_SQL = r"""
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

CREATE SCHEMA auth;
CREATE SCHEMA realtime;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA public, auth, realtime, storage TO anon, authenticated, service_role;

-- Supabase's auth.jwt(): the verified JWT claims PostgREST/Realtime set per request.
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$f$;

-- Supabase Realtime authorization: the server sets realtime.topic for the join.
CREATE TABLE realtime.messages (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    topic text NOT NULL,
    extension text NOT NULL,
    payload jsonb,
    event text,
    private boolean DEFAULT false,
    inserted_at timestamp NOT NULL DEFAULT now(),
    updated_at timestamp NOT NULL DEFAULT now(),
    PRIMARY KEY (id, inserted_at)
);
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON realtime.messages TO anon, authenticated;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT nullif(current_setting('realtime.topic', true), '')::text
$f$;
-- Supabase's server-side broadcast: a row in realtime.messages that Realtime
-- streams to subscribers after commit. Errors are downgraded to warnings.
CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    INSERT INTO realtime.messages (payload, event, topic, private, extension)
    VALUES (payload, event, topic, private, 'broadcast');
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ErrorSendingBroadcastMessage: %%', SQLERRM;  -- %% escapes the driver's paramstyle
END
$f$;

CREATE TABLE storage.buckets (
    id text PRIMARY KEY,
    name text NOT NULL,
    owner uuid,
    public boolean DEFAULT false,
    file_size_limit bigint,
    allowed_mime_types text[],
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

CREATE PUBLICATION supabase_realtime;

-- Supabase grants API roles full privileges on new public tables by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
"""


def create_disposable_database(admin_url: URL) -> URL:
    assert_disposable_target(admin_url)
    name = f"{DATABASE_PREFIX}{uuid.uuid4().hex[:12]}"
    engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with engine.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    engine.dispose()
    return admin_url.set(database=name)


def drop_disposable_database(admin_url: URL, url: URL) -> None:
    assert url.database and url.database.startswith(DATABASE_PREFIX)
    engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with engine.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{url.database}" WITH (FORCE)'))
    engine.dispose()


def install_supabase_stubs(url: URL) -> None:
    assert url.database and url.database.startswith(DATABASE_PREFIX)
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql(SUPABASE_STUB_SQL)
    engine.dispose()


def alembic_config(url: URL) -> Config:
    assert url.database and url.database.startswith(DATABASE_PREFIX)
    # No ini file: env.py would otherwise run logging.fileConfig and disable
    # the application's loggers for the rest of the test session.
    config = Config()
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    # env.py uses this explicit URL instead of building one from settings.
    config.set_main_option(
        "sqlalchemy.url", url.render_as_string(hide_password=False).replace("%", "%%")
    )
    return config


def migrate(url: URL, revision: str = "head") -> None:
    command.upgrade(alembic_config(url), revision)


def downgrade(url: URL, revision: str) -> None:
    command.downgrade(alembic_config(url), revision)


@contextmanager
def acting_as(conn: Connection, role: str, *, email: str | None = None, claims: dict | None = None,
              topic: str | None = None):
    """Run statements as a Supabase API role inside a savepoint, like PostgREST/Realtime do."""
    savepoint = conn.begin_nested()
    try:
        jwt = dict(claims or {})
        if email is not None:
            jwt.setdefault("email", email)
        if role == "authenticated":
            jwt.setdefault("role", "authenticated")
        conn.execute(text("SELECT set_config('request.jwt.claims', :claims, true)"),
                     {"claims": json.dumps(jwt) if jwt else ""})
        conn.execute(text("SELECT set_config('realtime.topic', :topic, true)"), {"topic": topic or ""})
        conn.execute(text(f"SET LOCAL ROLE {role}"))
        yield conn
    finally:
        savepoint.rollback()
