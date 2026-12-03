"""Per-user abuse limits shared by every API worker and instance.

Limits are generous for real use and only stop runaway clients or abuse:

* Trip join attempts: 5 per user per minute (valid and invalid codes alike),
  so join codes cannot be guessed quickly.
* Trip file uploads: 20 per user per 10 minutes.
* GPS pings: 30 per user per minute. The app sends at most one every 5 s.
* SOS alerts: 5 per user per 10 minutes; each one notifies the whole trip.
* Place searches (map location picker): 30 per user per minute.
* Smart Stops searches: 10 per user per minute; each may query two radii.

On PostgreSQL the counters live in ``rate_limit_counters``, so the limit holds
across Uvicorn workers and Render instances without extra infrastructure. Each
check is one atomic upsert in its own short transaction, committed even when
the request later fails (a failed join attempt still counts). Counting uses a
sliding-window approximation: the previous window's hits are weighted by how
much of it still overlaps the last ``window`` seconds.

SQLite (tests, local demos) uses an in-process limiter with the same limits.
If the shared store is unreachable, the in-process limiter is used for that
request instead of failing open completely.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from math import ceil
from time import time

from fastapi import HTTPException, status
from sqlalchemy import text

from app.services.trip_join_rate_limit import SlidingWindowRateLimiter

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Limit:
    max_hits: int
    window_seconds: int
    message: str


LIMITS = {
    "join": Limit(5, 60, "Too many trip join attempts. Please try again in {seconds} seconds."),
    "upload": Limit(20, 600, "Too many file uploads. Please try again in {seconds} seconds."),
    "telemetry": Limit(30, 60, "Too many location updates. Please try again in {seconds} seconds."),
    "geocode": Limit(30, 60, "Too many place searches. Please try again in {seconds} seconds."),
    "smart_stops": Limit(10, 60, "Too many Smart Stops searches. Please try again in {seconds} seconds."),
    "sos": Limit(5, 600, "Too many SOS alerts in a short time. Please call local emergency services if you need help."),
}

_local = {scope: SlidingWindowRateLimiter(max_attempts=limit.max_hits, window_seconds=limit.window_seconds)
          for scope, limit in LIMITS.items()}

_UPSERT = text("""
    INSERT INTO rate_limit_counters (scope, subject, window_start, hits)
    VALUES (:scope, :subject, :window_start, 1)
    ON CONFLICT (scope, subject, window_start) DO UPDATE SET hits = rate_limit_counters.hits + 1
    RETURNING hits
""")
_PREVIOUS = text("""
    SELECT hits FROM rate_limit_counters
    WHERE scope = :scope AND subject = :subject AND window_start = :window_start
""")


class SharedRateLimiter:
    """Fixed-window counters in PostgreSQL with sliding-window weighting."""

    def __init__(self, engine, clock=time):
        self.engine = engine
        self.clock = clock

    def consume(self, scope: str, subject: str) -> int | None:
        limit = LIMITS[scope]
        now = self.clock()
        window = limit.window_seconds
        window_start = int(now // window) * window
        with self.engine.begin() as connection:
            current = connection.execute(_UPSERT, {
                "scope": scope, "subject": subject, "window_start": window_start,
            }).scalar_one()
            previous = connection.execute(_PREVIOUS, {
                "scope": scope, "subject": subject, "window_start": window_start - window,
            }).scalar() or 0
        overlap = 1 - (now - window_start) / window
        if previous * overlap + current > limit.max_hits:
            return max(1, ceil(window_start + window - now))
        return None


_shared: SharedRateLimiter | None = None


def _shared_limiter() -> SharedRateLimiter | None:
    global _shared
    from app.database import engine

    if engine.dialect.name != "postgresql":
        return None
    if _shared is None or _shared.engine is not engine:
        _shared = SharedRateLimiter(engine)
    return _shared


def enforce_rate_limit(scope: str, user_id: int) -> None:
    limit = LIMITS[scope]
    retry_after = None
    shared = _shared_limiter()
    if shared is not None:
        try:
            retry_after = shared.consume(scope, str(user_id))
        except Exception as exc:  # noqa: BLE001 - keep protecting with the local limiter
            logger.error("Shared rate limiter unavailable (%s); using in-process limits.", type(exc).__name__)
            retry_after = _local[scope].consume(str(user_id))
    else:
        retry_after = _local[scope].consume(str(user_id))
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=limit.message.format(seconds=retry_after),
            headers={"Retry-After": str(retry_after)},
        )


def reset_rate_limits() -> None:
    """Reset the in-process limiters; used to isolate tests."""
    for limiter in _local.values():
        limiter.clear()


def delete_expired_counters(db, *, now: float | None = None) -> int:
    """Remove counters older than the longest window (run by the cleanup job)."""
    cutoff = int((now or time()) - 2 * max(limit.window_seconds for limit in LIMITS.values()))
    result = db.execute(text("DELETE FROM rate_limit_counters WHERE window_start < :cutoff"), {"cutoff": cutoff})
    db.commit()
    return result.rowcount or 0
