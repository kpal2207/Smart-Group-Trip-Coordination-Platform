"""Unit tests for the per-user abuse limits in app.services.rate_limits.

The shared (PostgreSQL) limiter is exercised here with a fake engine so its
window arithmetic, Retry-After value and fallback run in the normal SQLite
suite; test_database_security.py covers the same class against a real
PostgreSQL server.
"""

import dataclasses
import logging
from contextlib import contextmanager

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import OperationalError

import app.database
from app.models.rate_limit import RateLimitCounter
from app.services import rate_limits
from app.services.rate_limits import (
    LIMITS,
    SharedRateLimiter,
    delete_expired_counters,
    enforce_rate_limit,
)

EXPECTED_LIMITS = [
    # scope, max hits, window seconds, message shown to the user
    ("join", 5, 60, "Too many trip join attempts. Please try again in 60 seconds."),
    ("upload", 20, 600, "Too many file uploads. Please try again in 600 seconds."),
    ("telemetry", 30, 60, "Too many location updates. Please try again in 60 seconds."),
    ("geocode", 30, 60, "Too many place searches. Please try again in 60 seconds."),
    ("sos", 5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
]


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one(self):
        return self.value

    def scalar(self):
        return self.value


class FakeEngine:
    """Stands in for a PostgreSQL engine: returns fixed counter values and records queries."""

    def __init__(self, current=1, previous=None, dialect="postgresql", fail=False):
        self.current = current
        self.previous = previous
        self.dialect = type("Dialect", (), {"name": dialect})()
        self.fail = fail
        self.calls = []
        self.statements = []

    @contextmanager
    def begin(self):
        if self.fail:
            raise OperationalError("SELECT 1", {}, Exception("connection refused"))
        engine = self

        class Connection:
            def execute(self, statement, params):
                engine.statements.append(" ".join(str(statement).split()))
                engine.calls.append(params)
                return _Result(engine.current if len(engine.calls) % 2 == 1 else engine.previous)

        yield Connection()


@pytest.fixture
def shared_engine(monkeypatch):
    """Make the module believe the app runs on PostgreSQL, with a fresh shared limiter."""
    engine = FakeEngine()
    monkeypatch.setattr(app.database, "engine", engine)
    monkeypatch.setattr(rate_limits, "_shared", None)
    return engine


@pytest.mark.parametrize("scope, max_hits, window, message", EXPECTED_LIMITS)
def test_each_scope_refuses_the_request_after_its_limit(scope, max_hits, window, message):
    for _ in range(max_hits):
        enforce_rate_limit(scope, 4242)

    with pytest.raises(HTTPException) as refused:
        enforce_rate_limit(scope, 4242)

    assert refused.value.status_code == 429
    assert refused.value.detail == message
    assert refused.value.headers == {"Retry-After": str(window)}
    enforce_rate_limit(scope, 4243)  # another user is not affected


def test_limits_are_immutable():
    with pytest.raises(dataclasses.FrozenInstanceError):
        LIMITS["join"].max_hits = 100


def test_sqlite_uses_the_in_process_limiter_without_errors(monkeypatch, caplog):
    monkeypatch.setattr(app.database, "engine", FakeEngine(dialect="sqlite"))
    monkeypatch.setattr(rate_limits, "_shared", None)

    assert rate_limits._shared_limiter() is None
    with caplog.at_level(logging.ERROR, logger=rate_limits.__name__):
        enforce_rate_limit("geocode", 7)
    assert caplog.records == []


def test_first_use_on_postgresql_creates_the_shared_limiter(monkeypatch):
    # Uses the module's own initial state (no reset of _shared) to check it starts empty.
    monkeypatch.setattr(rate_limits, "_shared", rate_limits._shared)  # restored after the test
    engine = FakeEngine()
    monkeypatch.setattr(app.database, "engine", engine)
    assert rate_limits._shared_limiter().engine is engine


def test_postgresql_reuses_one_shared_limiter_per_engine(shared_engine, monkeypatch):
    first = rate_limits._shared_limiter()
    assert isinstance(first, SharedRateLimiter)
    assert first.engine is shared_engine
    assert rate_limits._shared_limiter() is first

    replacement = FakeEngine()
    monkeypatch.setattr(app.database, "engine", replacement)
    second = rate_limits._shared_limiter()
    assert second is not first
    assert second.engine is replacement


def test_shared_limiter_counts_the_current_and_previous_window():
    engine = FakeEngine(current=1, previous=None)
    assert SharedRateLimiter(engine, clock=lambda: 125.0).consume("join", "9") is None
    assert engine.calls == [
        {"scope": "join", "subject": "9", "window_start": 120},
        {"scope": "join", "subject": "9", "window_start": 60},
    ]


def test_shared_limiter_upserts_the_current_window_and_reads_the_previous_one():
    engine = FakeEngine()
    SharedRateLimiter(engine, clock=lambda: 125.0).consume("join", "9")
    upsert, previous = engine.statements
    assert upsert.startswith("INSERT INTO rate_limit_counters (scope, subject, window_start, hits)")
    assert "ON CONFLICT (scope, subject, window_start) DO UPDATE SET hits = rate_limit_counters.hits + 1" in upsert
    assert upsert.endswith("RETURNING hits")
    assert previous == (
        "SELECT hits FROM rate_limit_counters "
        "WHERE scope = :scope AND subject = :subject AND window_start = :window_start"
    )


def test_shared_limiter_treats_a_missing_previous_window_as_zero():
    # At the very start of a window the previous one would count fully; with no
    # previous counter, 5 hits are still within the limit of 5.
    engine = FakeEngine(current=5, previous=None)
    assert SharedRateLimiter(engine, clock=lambda: 120.0).consume("join", "9") is None


def test_shared_limiter_weights_the_previous_window_by_its_overlap():
    # 15 s into a 60 s window: 75% of the previous window still counts.
    under = FakeEngine(current=2, previous=4)  # 4 * 0.75 + 2 = 5, not over 5
    assert SharedRateLimiter(under, clock=lambda: 135.0).consume("join", "9") is None

    over = FakeEngine(current=3, previous=4)  # 4 * 0.75 + 3 = 6, over 5
    assert SharedRateLimiter(over, clock=lambda: 135.0).consume("join", "9") == 45


def test_shared_limiter_retry_after_is_at_least_one_second():
    engine = FakeEngine(current=6, previous=0)
    assert SharedRateLimiter(engine, clock=lambda: 179.5).consume("join", "9") == 1


def test_enforce_uses_the_shared_limiter_on_postgresql(shared_engine):
    shared_engine.current = 6
    with pytest.raises(HTTPException) as refused:
        enforce_rate_limit("join", 9)
    assert refused.value.status_code == 429
    assert len(shared_engine.calls) == 2

    shared_engine.current = 1
    enforce_rate_limit("join", 9)


def test_falls_back_to_in_process_limits_when_the_database_fails(shared_engine, caplog):
    shared_engine.fail = True
    with caplog.at_level(logging.ERROR, logger=rate_limits.__name__):
        for _ in range(5):
            enforce_rate_limit("join", 31)
        with pytest.raises(HTTPException) as refused:
            enforce_rate_limit("join", 31)

    assert refused.value.status_code == 429
    assert [record.getMessage() for record in caplog.records][0] == (
        "Shared rate limiter unavailable (OperationalError); using in-process limits."
    )


def test_delete_expired_counters_keeps_the_last_two_longest_windows(db):
    # Longest window is 600 s, so counters older than now - 1200 s are removed.
    for window_start in (8_799, 8_800, 9_900):
        db.add(RateLimitCounter(scope="upload", subject="1", window_start=window_start, hits=1))
    db.commit()

    assert delete_expired_counters(db, now=10_000) == 1
    remaining = sorted(row.window_start for row in db.query(RateLimitCounter).all())
    assert remaining == [8_800, 9_900]
    assert delete_expired_counters(db, now=10_000) == 0
