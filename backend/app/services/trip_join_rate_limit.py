"""Process-local sliding-window limiter for authenticated trip-code joins.

Both the JSON-code endpoint and share-link endpoint call the same
``join_trip_by_code`` service, so a user's attempts are counted together.

The default allows five attempts per user in a rolling 60-second window.
For a multi-worker/multi-instance deployment, replace this process-local
store with a shared store (for example Redis) so limits are global.
"""

from __future__ import annotations

from collections import deque
from math import ceil
from threading import Lock
from time import monotonic
from typing import Callable

from fastapi import HTTPException, status


DEFAULT_MAX_ATTEMPTS = 5
DEFAULT_WINDOW_SECONDS = 60


class SlidingWindowRateLimiter:
    """Thread-safe, per-key sliding-window attempt limiter."""

    def __init__(
        self,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
        window_seconds: int = DEFAULT_WINDOW_SECONDS,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        if max_attempts < 1:
            raise ValueError("max_attempts must be at least 1")
        if window_seconds < 1:
            raise ValueError("window_seconds must be at least 1")

        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._clock = clock
        self._attempts: dict[str, deque[float]] = {}
        self._lock = Lock()

    def consume(self, key: str) -> int | None:
        """Record an attempt, returning retry-after seconds when blocked."""
        

        with self._lock:
            now = self._clock()
            cutoff = now - self.window_seconds
            # Prune expired entries for all keys, not only the current user,
            # so inactive users do not accumulate indefinitely in memory.
            for existing_key, timestamps in list(self._attempts.items()):
                while timestamps and timestamps[0] <= cutoff:
                    timestamps.popleft()
                if not timestamps:
                    del self._attempts[existing_key]

            timestamps = self._attempts.setdefault(key, deque())
            if len(timestamps) >= self.max_attempts:
                remaining = self.window_seconds - (now - timestamps[0])
                return max(1, ceil(remaining))

            timestamps.append(now)
            return None

    def clear(self) -> None:
        """Clear all buckets; primarily useful for isolated tests."""
        with self._lock:
            self._attempts.clear()


_join_attempt_limiter = SlidingWindowRateLimiter()


def enforce_trip_join_rate_limit(user_id: int) -> None:
    """Reject excessive trip-code attempts for the authenticated account."""
    retry_after = _join_attempt_limiter.consume(str(user_id))
    if retry_after is None:
        return

    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=(
            "Too many trip join attempts. "
            f"Please try again in {retry_after} seconds."
        ),
        headers={"Retry-After": str(retry_after)},
    )


def reset_trip_join_rate_limit() -> None:
    """Reset limiter state between tests."""
    _join_attempt_limiter.clear()
