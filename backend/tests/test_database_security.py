"""Database and Supabase Realtime authorization regression tests.

The PostgreSQL tests run only when CONVOYSYNC_TEST_POSTGRES_ADMIN_URL points at a
local, disposable PostgreSQL server (see tests/postgres_harness.py). They apply
the real Alembic migrations to a fresh database with stand-ins for the Supabase
objects, then act as the `anon` and `authenticated` API roles exactly as the
Supabase Data API and Realtime authorization do.
"""

from datetime import date, timedelta
import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

import app.models  # noqa: F401 - registers every model on Base.metadata
from app.database import Base
from app.models.expense import Notification
from app.models.sos import SOSAlert
from app.models.trip import MemberRole, RSVPStatus, Trip, TripMember
from app.models.user import User

from tests import postgres_harness as harness

MIGRATION = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "e5f6a7b8c9d0_secure_tables_and_realtime_channels.py"
SECURE_REVISION = "e5f6a7b8c9d0"
PREVIOUS_REVISION = "f1a2b3c4d5e6"  # parent of the security migration


def _load_migration():
    spec = importlib.util.spec_from_file_location("secure_tables_migration", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_every_model_table_is_secured_by_the_rls_migration():
    """A new table must ship with a migration that enables RLS and revokes API access."""
    # storage_deletion_queue is created and secured by b8c9d0e1f2a3 itself.
    # Later tables are created and secured by their own migrations
    # (b8c9d0e1f2a3, d0e1f2a3b4c5); the PostgreSQL tests check them too.
    secured = set(_load_migration().APPLICATION_TABLES) | {"storage_deletion_queue", "rate_limit_counters", "travel_records"}
    assert set(Base.metadata.tables) - secured == set()


ADMIN_URL = harness.admin_url_from_env()
pg_only = pytest.mark.skipif(ADMIN_URL is None, reason=f"set {harness.ADMIN_URL_ENV} to a local disposable PostgreSQL")

HOST, MEMBER, OUTSIDER, OTHER_HOST = "host@example.com", "member@example.com", "outsider@example.com", "other@example.com"
ACTIVE, OTHER, ENDED, EXPIRED = 1, 2, 3, 4


def _seed(url):
    engine = create_engine(url)
    today = date.today()
    with Session(engine) as session:
        users = {email: User(name=email.split("@")[0], email=email, password_hash="supabase_managed")
                 for email in (HOST, MEMBER, OUTSIDER, OTHER_HOST)}
        session.add_all(users.values())
        session.flush()

        def trip(trip_id, host, *, status="active", end=today + timedelta(days=2)):
            session.add(Trip(id=trip_id, title=f"Trip {trip_id}", destination="Goa", start_date=today - timedelta(days=3),
                             end_date=end, host_id=users[host].id, trip_code=f"CODE000{trip_id}", trip_status=status))
            session.flush()

        def member(trip_id, email, role=MemberRole.member):
            session.add(TripMember(trip_id=trip_id, user_id=users[email].id, role=role, rsvp_status=RSVPStatus.going))

        trip(ACTIVE, HOST)
        trip(OTHER, OTHER_HOST)
        trip(ENDED, HOST, status="ended")
        trip(EXPIRED, HOST, end=today - timedelta(days=1))
        for trip_id in (ACTIVE, ENDED, EXPIRED):
            member(trip_id, HOST, MemberRole.host)
            member(trip_id, MEMBER)
        member(OTHER, OTHER_HOST, MemberRole.host)

        session.add_all([
            SOSAlert(trip_id=ACTIVE, user_id=users[MEMBER].id),
            SOSAlert(trip_id=OTHER, user_id=users[OTHER_HOST].id),
            Notification(user_id=users[HOST].id, trip_id=ACTIVE, message="for host", notification_type="t"),
            Notification(user_id=users[MEMBER].id, trip_id=ACTIVE, message="for member", notification_type="t"),
        ])
        session.commit()
    with engine.begin() as conn:
        conn.execute(text("SELECT setval(pg_get_serial_sequence('trips', 'id'), 10)"))
    engine.dispose()


@pytest.fixture(scope="module")
def secured_db():
    if ADMIN_URL is None:
        pytest.skip(f"set {harness.ADMIN_URL_ENV}")
    url = harness.create_disposable_database(ADMIN_URL)
    try:
        harness.install_supabase_stubs(url)
        harness.migrate(url)
        _seed(url)
        engine = create_engine(url)
        yield engine
        engine.dispose()
    finally:
        harness.drop_disposable_database(ADMIN_URL, url)


@pytest.fixture
def conn(secured_db):
    with secured_db.connect() as connection:
        transaction = connection.begin()
        yield connection
        transaction.rollback()


def _public_tables(conn):
    return conn.execute(text(
        "SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY 1"
    )).all()


def _can_receive(conn, topic, *, email=None, extension="broadcast", claims=None):
    conn.execute(text("INSERT INTO realtime.messages (topic, extension, event) VALUES (:t, :e, 'probe')"),
                 {"t": topic, "e": extension})
    with harness.acting_as(conn, "authenticated", email=email, claims=claims, topic=topic):
        return conn.execute(text("SELECT count(*) FROM realtime.messages WHERE topic = :t AND extension = :e"),
                            {"t": topic, "e": extension}).scalar() > 0


def _can_send(conn, topic, *, email=None, extension="broadcast"):
    try:
        with harness.acting_as(conn, "authenticated", email=email, topic=topic):
            conn.execute(text("INSERT INTO realtime.messages (topic, extension, event) VALUES (:t, :e, 'probe')"),
                         {"t": topic, "e": extension})
        return True
    except DBAPIError as exc:
        assert "row-level security" in str(exc.orig)
        return False


# --- Tables and Data API exposure -------------------------------------------------

@pg_only
def test_rls_is_enabled_on_every_public_table_without_the_production_trigger(conn):
    tables = _public_tables(conn)
    assert {name for name, _ in tables} >= set(Base.metadata.tables)
    assert [name for name, rls in tables if not rls] == []
    assert conn.execute(text("SELECT count(*) FROM pg_event_trigger WHERE evtname = 'ensure_rls'")).scalar() == 0


@pg_only
def test_api_roles_have_no_table_privileges_except_realtime_reads(conn):
    granted = conn.execute(text(
        "SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants "
        "WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated') ORDER BY 1, 2, 3"
    )).all()
    assert granted == [("authenticated", "notifications", "SELECT"), ("authenticated", "sos_alerts", "SELECT")]
    sequences = conn.execute(text(
        "SELECT count(*) FROM information_schema.role_usage_grants "
        "WHERE object_schema = 'public' AND grantee IN ('anon', 'authenticated')"
    )).scalar()
    assert sequences == 0


@pg_only
@pytest.mark.parametrize("table", sorted(Base.metadata.tables))
def test_public_key_cannot_read_or_write_any_table(conn, table):
    for statement in (f'SELECT * FROM public."{table}" LIMIT 1', f'DELETE FROM public."{table}"'):
        with pytest.raises(DBAPIError, match="permission denied"):
            with harness.acting_as(conn, "anon"):
                conn.execute(text(statement))


@pg_only
@pytest.mark.parametrize("table", sorted(set(Base.metadata.tables) - {"sos_alerts", "notifications"}))
def test_signed_in_users_cannot_read_tables_directly(conn, table):
    with pytest.raises(DBAPIError, match="permission denied"):
        with harness.acting_as(conn, "authenticated", email=HOST):
            conn.execute(text(f'SELECT * FROM public."{table}" LIMIT 1'))


@pg_only
@pytest.mark.parametrize("statement", [
    "INSERT INTO public.notifications (user_id, trip_id, message, notification_type, is_read, created_at) "
    "VALUES (1, 1, 'x', 't', false, now())",
    "UPDATE public.notifications SET is_read = true",
    "DELETE FROM public.sos_alerts",
])
def test_realtime_readable_tables_stay_read_only_for_users(conn, statement):
    with pytest.raises(DBAPIError, match="permission denied"):
        with harness.acting_as(conn, "authenticated", email=HOST):
            conn.execute(text(statement))


@pg_only
def test_users_only_receive_their_own_notifications(conn):
    for email, expected in ((HOST, ["for host"]), (MEMBER, ["for member"]), (OUTSIDER, [])):
        with harness.acting_as(conn, "authenticated", email=email):
            assert conn.execute(text("SELECT message FROM public.notifications ORDER BY id")).scalars().all() == expected


@pg_only
def test_sos_rows_are_visible_only_to_trip_members(conn):
    for email, expected in ((MEMBER, [ACTIVE]), (HOST, [ACTIVE]), (OTHER_HOST, [OTHER]), (OUTSIDER, [])):
        with harness.acting_as(conn, "authenticated", email=email):
            assert conn.execute(text("SELECT trip_id FROM public.sos_alerts ORDER BY trip_id")).scalars().all() == expected


@pg_only
def test_profile_metadata_email_never_grants_access(conn):
    claims = {"user_metadata": {"email": HOST}}
    with harness.acting_as(conn, "authenticated", email="", claims=claims):
        assert conn.execute(text("SELECT count(*) FROM public.notifications")).scalar() == 0
    assert not _can_receive(conn, f"convoy:{ACTIVE}", email="", claims=claims)


@pg_only
def test_policy_helpers_are_not_callable_with_the_public_key(conn):
    with pytest.raises(DBAPIError, match="permission denied"):
        with harness.acting_as(conn, "anon"):
            conn.execute(text("SELECT app_private.is_trip_member(1)"))


# --- Realtime: live convoy GPS -----------------------------------------------------
# Browsers only receive on convoy, SOS and lifecycle channels; the backend
# publishes with realtime.send() (see test_backend_publishes_server_attested_messages).

def convoy(trip_id, epoch=1):
    return f"convoy:{trip_id}:{epoch}"


@pg_only
def test_active_trip_members_receive_convoy_pings(conn):
    for email in (HOST, MEMBER):
        assert _can_receive(conn, convoy(ACTIVE), email=email)


@pg_only
@pytest.mark.parametrize("email", [HOST, MEMBER, OUTSIDER])
@pytest.mark.parametrize("topic", [convoy(ACTIVE), f"sos-alerts:{ACTIVE}", f"trip-lifecycle:{ACTIVE}"])
@pytest.mark.parametrize("extension", ["broadcast", "presence"])
def test_browsers_cannot_publish_on_server_attested_channels(conn, email, topic, extension):
    """Regression: members could broadcast pings claiming another member's user_id."""
    assert not _can_send(conn, topic, email=email, extension=extension)


@pg_only
@pytest.mark.parametrize("email, trip_id", [
    (OUTSIDER, ACTIVE),        # signed in, not a member
    (OTHER_HOST, ACTIVE),      # host of a different trip
    (MEMBER, OTHER),           # member probing another trip's channel
    (MEMBER, ENDED),           # host ended the trip
    (MEMBER, EXPIRED),         # end date has passed
    (MEMBER, 999),             # trip does not exist
])
def test_convoy_channel_rejects_unauthorized_listeners(conn, email, trip_id):
    assert not _can_receive(conn, convoy(trip_id), email=email)


@pg_only
def test_convoy_channel_only_admits_the_current_epoch(conn):
    """Removing a member bumps the epoch; the old channel admits nobody."""
    conn.execute(text("UPDATE trips SET realtime_epoch = 2 WHERE id = :id"), {"id": ACTIVE})
    assert not _can_receive(conn, convoy(ACTIVE, 1), email=MEMBER)
    assert _can_receive(conn, convoy(ACTIVE, 2), email=MEMBER)
    conn.execute(text("DELETE FROM trip_members WHERE trip_id = :id AND user_id = "
                      "(SELECT id FROM users WHERE email = :email)"), {"id": ACTIVE, "email": MEMBER})
    assert not _can_receive(conn, convoy(ACTIVE, 2), email=MEMBER)


@pg_only
@pytest.mark.parametrize("topic", [
    f"convoy:{ACTIVE}", f"convoy:{ACTIVE}:1 ", f"convoy:0{ACTIVE}:1", f"convoy:{ACTIVE}:01", f"convoy:{ACTIVE}:1;",
    f"Convoy:{ACTIVE}:1", "convoy::1", f"xconvoy:{ACTIVE}:1", f"convoy:{ACTIVE}:1:extra", "convoy:99999999999:1",
])
def test_convoy_policy_accepts_only_exact_topics(conn, topic):
    assert not _can_receive(conn, topic, email=MEMBER)


@pg_only
def test_convoy_channel_requires_a_signed_in_user(conn):
    topic = convoy(ACTIVE)
    conn.execute(text("INSERT INTO realtime.messages (topic, extension, event) VALUES (:t, 'broadcast', 'probe')"), {"t": topic})
    with harness.acting_as(conn, "anon", topic=topic):
        assert conn.execute(text("SELECT count(*) FROM realtime.messages")).scalar() == 0
    assert not _can_receive(conn, topic, email=None)


@pg_only
@pytest.mark.parametrize("extension", ["presence", "postgres_changes"])
def test_only_broadcast_messages_are_authorized_on_convoy_topics(conn, extension):
    assert not _can_receive(conn, convoy(ACTIVE), email=MEMBER, extension=extension)


@pg_only
def test_simulation_channel_is_member_writable_for_active_trips_only(conn):
    topic = f"convoy-sim:{ACTIVE}"
    assert _can_receive(conn, topic, email=MEMBER) and _can_send(conn, topic, email=MEMBER)
    assert not _can_receive(conn, topic, email=OUTSIDER) and not _can_send(conn, topic, email=OUTSIDER)
    assert not _can_send(conn, f"convoy-sim:{ENDED}", email=HOST)
    assert not _can_send(conn, topic, email=MEMBER, extension="presence")


# --- Realtime: SOS and trip lifecycle ------------------------------------------------

@pg_only
def test_sos_channel_admits_members_now_that_lookup_tables_have_rls(conn):
    """Regression: the previous policy queried RLS-protected tables as the user and denied everyone."""
    assert _can_receive(conn, f"sos-alerts:{ACTIVE}", email=MEMBER)
    assert not _can_receive(conn, f"sos-alerts:{ACTIVE}", email=OUTSIDER)
    assert not _can_receive(conn, f"sos-alerts:{OTHER}", email=MEMBER)


@pg_only
def test_trip_lifecycle_signals_reach_members_only(conn):
    topic = f"trip-lifecycle:{ACTIVE}"
    assert _can_receive(conn, topic, email=MEMBER)
    assert _can_receive(conn, f"trip-lifecycle:{ENDED}", email=MEMBER)
    assert not _can_receive(conn, topic, email=OUTSIDER)


@pg_only
def test_channel_policies_do_not_cross_topic_prefixes(conn):
    assert not _can_receive(conn, f"sos-alerts:{ENDED}x", email=HOST)
    assert not _can_receive(conn, f"trip-lifecycle:{OTHER}", email=HOST)
    assert not _can_receive(conn, f"convoy-sim:{ACTIVE}:1", email=HOST)


@pg_only
def test_backend_publishes_server_attested_messages(secured_db):
    """The backend's realtime.send() path writes private broadcasts members can receive."""
    from app.services import realtime

    realtime._availability.clear()
    with Session(secured_db) as session:
        realtime.publish(session, convoy(ACTIVE), "telemetry_ping", {"user_id": 2, "latitude": None})
        session.commit()
    with secured_db.connect() as connection, connection.begin() as transaction:
        row = connection.execute(text(
            "SELECT event, private, extension, payload FROM realtime.messages WHERE topic = :t"
        ), {"t": convoy(ACTIVE)}).one()
        assert row.event == "telemetry_ping" and row.private is True and row.extension == "broadcast"
        assert row.payload == {"user_id": 2, "latitude": None}
        with harness.acting_as(connection, "authenticated", email=MEMBER, topic=convoy(ACTIVE)):
            assert connection.execute(text("SELECT count(*) FROM realtime.messages")).scalar() == 1
        with harness.acting_as(connection, "authenticated", email=OUTSIDER, topic=convoy(ACTIVE)):
            assert connection.execute(text("SELECT count(*) FROM realtime.messages")).scalar() == 0
        transaction.rollback()
    with secured_db.begin() as connection:
        connection.execute(text("DELETE FROM realtime.messages"))


@pg_only
def test_failed_realtime_publish_does_not_roll_back_the_change(secured_db):
    from app.services import realtime

    realtime._availability.clear()
    with Session(secured_db) as session:
        session.execute(text("UPDATE trips SET title = 'Renamed' WHERE id = :id"), {"id": OTHER})
        session.execute(text("ALTER TABLE realtime.messages ADD CONSTRAINT block_all CHECK (false)"))
        realtime.publish(session, "trip-lifecycle:2", "trip_changed", {"trip_id": OTHER})
        session.execute(text("ALTER TABLE realtime.messages DROP CONSTRAINT block_all"))
        assert session.execute(text("SELECT title FROM trips WHERE id = :id"), {"id": OTHER}).scalar() == "Renamed"
        session.rollback()


# --- Storage deletion queue ---------------------------------------------------------

@pg_only
def test_cascading_trip_delete_queues_storage_objects(conn):
    conn.execute(text(
        "INSERT INTO trip_files (trip_id, filename, size_bytes, storage_path, contents, uploaded_at) "
        "VALUES (:t, 'a.pdf', 3, 'trips/3/abc', NULL, now()), (:t, 'b.txt', 1, NULL, 'x', now())"
    ), {"t": ENDED})
    conn.execute(text("DELETE FROM trips WHERE id = :t"), {"t": ENDED})
    assert conn.execute(text("SELECT object_path FROM storage_deletion_queue")).scalars().all() == ["trips/3/abc"]


# --- Migration reversibility ---------------------------------------------------------

@pg_only
def test_security_migration_downgrades_and_reapplies_cleanly():
    url = harness.create_disposable_database(ADMIN_URL)
    try:
        harness.install_supabase_stubs(url)
        harness.migrate(url)
        harness.downgrade(url, PREVIOUS_REVISION)
        engine = create_engine(url)
        with engine.connect() as connection:
            policies = connection.execute(text(
                "SELECT policyname FROM pg_policies WHERE schemaname = 'realtime' ORDER BY 1"
            )).scalars().all()
            assert policies == ["sos_members_insert_private_channel", "sos_members_select_private_channel"]
            # Downgrade keeps the tables protected rather than re-opening the Data API.
            assert [name for name, rls in _public_tables(connection) if not rls] == []
        engine.dispose()
        harness.migrate(url)
    finally:
        harness.drop_disposable_database(ADMIN_URL, url)


# --- Trip file storage -------------------------------------------------------------

@pg_only
def test_trip_files_bucket_is_private_with_size_and_type_limits(conn):
    bucket = conn.execute(text(
        "SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'trip-files'"
    )).one()
    assert bucket.public is False
    assert bucket.file_size_limit == 5 * 1024 * 1024
    assert sorted(bucket.allowed_mime_types) == [
        "application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain",
    ]


@pg_only
@pytest.mark.parametrize("contents, path", [(None, None), (b"x", "trips/1/abc")])
def test_trip_file_rows_hold_exactly_one_storage_location(conn, contents, path):
    with pytest.raises(DBAPIError, match="ck_trip_files_single_location"):
        with conn.begin_nested():
            conn.execute(text(
                "INSERT INTO trip_files (trip_id, filename, size_bytes, contents, storage_path, uploaded_at) "
                "VALUES (1, 'a.txt', 1, :contents, :path, now())"
            ), {"contents": contents, "path": path})


@pg_only
def test_storage_migration_refuses_to_downgrade_over_stored_objects():
    url = harness.create_disposable_database(ADMIN_URL)
    try:
        harness.install_supabase_stubs(url)
        harness.migrate(url)
        _seed(url)
        engine = create_engine(url)
        with engine.begin() as connection:
            connection.execute(text(
                "INSERT INTO trip_files (trip_id, filename, size_bytes, storage_path, uploaded_at) "
                "VALUES (1, 'a.pdf', 3, 'trips/1/abc', now())"
            ))
        engine.dispose()
        with pytest.raises(RuntimeError, match="live in Supabase Storage"):
            harness.downgrade(url, SECURE_REVISION)
    finally:
        harness.drop_disposable_database(ADMIN_URL, url)


# --- Account binding (users.auth_subject) -----------------------------------------

SUBJECT = "6f1c1f3e-2b7a-4c1e-9d55-0d3b7c9a1e10"
OTHER_SUBJECT = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"


@pg_only
def test_policies_follow_the_supabase_user_id_once_an_account_is_bound(conn):
    conn.execute(text("UPDATE users SET auth_subject = :s WHERE email = :e"), {"s": SUBJECT, "e": MEMBER})
    topic = convoy(ACTIVE)
    # The bound Supabase user keeps access, even after changing their email.
    assert _can_receive(conn, topic, email=MEMBER, claims={"sub": SUBJECT})
    assert _can_receive(conn, topic, email="renamed@example.com", claims={"sub": SUBJECT})
    # A different Supabase user presenting the same email gets nothing.
    assert not _can_receive(conn, topic, email=MEMBER, claims={"sub": OTHER_SUBJECT})
    with harness.acting_as(conn, "authenticated", email=MEMBER, claims={"sub": OTHER_SUBJECT}):
        assert conn.execute(text("SELECT count(*) FROM public.notifications")).scalar() == 0
    with harness.acting_as(conn, "authenticated", email=MEMBER, claims={"sub": SUBJECT}):
        assert conn.execute(text("SELECT message FROM public.notifications")).scalars().all() == ["for member"]


@pg_only
def test_unbound_accounts_still_match_by_email_case_insensitively(conn):
    assert _can_receive(conn, convoy(ACTIVE), email=MEMBER.upper(), claims={"sub": OTHER_SUBJECT})



# --- Shared rate limiting ------------------------------------------------------------

@pg_only
def test_rate_limits_are_shared_across_connections_and_survive_failed_requests(secured_db):
    """Regression: limits lived in each worker's memory, so N workers allowed N times the limit."""
    from app.services.rate_limits import LIMITS, SharedRateLimiter

    clock = [1_000_020.0]
    worker_a = SharedRateLimiter(secured_db, clock=lambda: clock[0])
    worker_b = SharedRateLimiter(create_engine(secured_db.url), clock=lambda: clock[0])
    allowed = LIMITS["join"].max_hits
    results = [(worker_a if index % 2 else worker_b).consume("join", "42") for index in range(allowed)]
    assert results == [None] * allowed
    assert worker_a.consume("join", "42") is not None      # the sixth attempt, on either worker
    assert worker_b.consume("join", "7") is None            # other users are unaffected
    # Hits were committed independently of any request transaction.
    with secured_db.connect() as connection:
        assert connection.execute(text(
            "SELECT hits FROM rate_limit_counters WHERE scope = 'join' AND subject = '42'"
        )).scalar() == allowed + 1
    # A full window later the earlier burst no longer counts.
    clock[0] += 2 * LIMITS["join"].window_seconds
    assert worker_a.consume("join", "42") is None
    worker_b.engine.dispose()
    with secured_db.begin() as connection:
        connection.execute(text("DELETE FROM rate_limit_counters"))


@pg_only
def test_expired_rate_limit_counters_are_cleaned_up(secured_db):
    from app.services.rate_limits import SharedRateLimiter, delete_expired_counters

    SharedRateLimiter(secured_db, clock=lambda: 1_000.0).consume("upload", "1")
    SharedRateLimiter(secured_db, clock=lambda: 900_000.0).consume("upload", "1")
    with Session(secured_db) as session:
        assert delete_expired_counters(session, now=900_000.0) == 1
    with secured_db.begin() as connection:
        assert connection.execute(text("SELECT count(*) FROM rate_limit_counters")).scalar() == 1
        connection.execute(text("DELETE FROM rate_limit_counters"))


@pg_only
def test_concurrent_first_expenses_enforce_one_currency(secured_db, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from queue import Queue
    from threading import Event
    from time import monotonic, sleep

    from fastapi import HTTPException

    from app.models.expense import Expense
    from app.schemas.expense import ExpenseCreate
    from app.services.expense import expenses

    with Session(secured_db) as db:
        host = db.query(User).filter_by(email=HOST).one()
        today = date.today()
        trip = Trip(host_id=host.id, title="Expense currency race", destination="Goa",
                    start_date=today, end_date=today, trip_code="CSTEST85", trip_status="active")
        db.add(trip)
        db.flush()
        db.add(TripMember(trip_id=trip.id, user_id=host.id, role=MemberRole.host))
        trip_id, host_id = trip.id, host.id
        db.commit()

    first_checked = Event()
    release_first = Event()
    second_pid = Queue()
    ledger_currencies = expenses.trip_ledger_currencies

    def pause_first_currency_check(db, trip_id):
        currencies = ledger_currencies(db, trip_id)
        if not first_checked.is_set():
            first_checked.set()
            assert release_first.wait(10), "First expense was never released"
        return currencies

    def record(currency):
        with Session(secured_db) as db:
            if currency == "USD":
                second_pid.put(db.execute(text("select pg_backend_pid()")).scalar_one())
            expense = ExpenseCreate(title=currency, amount="100", currency=currency,
                                    payer_id=host_id, member_ids=[host_id])
            try:
                return expenses.record_expense(db, trip_id, expense, db.get(User, host_id)).currency
            except HTTPException as exc:
                return exc.status_code

    monkeypatch.setattr(expenses, "trip_ledger_currencies", pause_first_currency_check)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(record, "INR")
        try:
            assert first_checked.wait(5), "First expense did not reach the currency check"
            second = pool.submit(record, "USD")
            pid = second_pid.get(timeout=5)
            deadline = monotonic() + 5
            with secured_db.connect() as connection:
                while not connection.execute(text("select pg_blocking_pids(:pid)"), {"pid": pid}).scalar_one():
                    assert monotonic() < deadline, "Second expense did not wait on the trip lock"
                    sleep(0.02)
        finally:
            release_first.set()
        assert first.result(timeout=5) == "INR"
        assert second.result(timeout=5) == 409

    with Session(secured_db) as db:
        assert [row.currency for row in db.query(Expense).filter_by(trip_id=trip_id)] == ["INR"]
