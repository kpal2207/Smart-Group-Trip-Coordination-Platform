"""Announce successful trip writes so other members refetch instead of polling.

After a POST/PUT/PATCH/DELETE under ``/trips/<id>/<area>`` succeeds (status
below 400), the backend publishes ``trip_changed`` with ``reason=<area>`` on the
trip's private lifecycle channel. The hint carries no data; members refetch
through the API, which re-checks their access. The decision is made on the
final response status, so rejected and invalid requests announce nothing.
"""

import logging
import re

from starlette.concurrency import run_in_threadpool

from app.database import get_db
from app.services.realtime import publish_trip_changed

logger = logging.getLogger(__name__)
WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
ANNOUNCED_AREAS = ("bookings", "collaboration", "costs", "files", "itinerary", "journal", "lists", "transports")
_PATH = re.compile(r"^/trips/([1-9][0-9]{0,9})/(" + "|".join(ANNOUNCED_AREAS) + r")(?:/|$)")


def announced_change(method: str, path: str, status_code: int) -> tuple[int, str] | None:
    if method not in WRITE_METHODS or status_code >= 400:
        return None
    match = _PATH.match(path)
    return (int(match.group(1)), match.group(2)) if match else None


def _announce(app, trip_id: int, area: str) -> None:
    provider = app.dependency_overrides.get(get_db, get_db)
    sessions = provider()
    db = next(sessions)
    try:
        publish_trip_changed(db, trip_id, area)
        db.commit()
    except Exception as exc:  # noqa: BLE001 - a missed hint only delays a refresh
        db.rollback()
        logger.warning("Could not announce %s change for trip %s: %s", area, trip_id, type(exc).__name__)
    finally:
        sessions.close()


def install_change_announcements(app) -> None:
    @app.middleware("http")
    async def announce_trip_writes(request, call_next):
        response = await call_next(request)
        change = announced_change(request.method, request.url.path, response.status_code)
        if change is not None:
            await run_in_threadpool(_announce, request.app, *change)
        return response
