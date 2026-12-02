"""Server-attested Supabase Realtime broadcasts.

Browsers only *receive* on trip channels; every convoy, SOS and lifecycle
message is published here, from the same database transaction that stores the
underlying change. Sender identity therefore comes from the verified API token
(never from a client payload), and a message is delivered only if the change
commits: `realtime.send()` writes to `realtime.messages`, which Supabase
Realtime streams after commit.

Topics (authorized for receiving by the e5f6a7b8c9d0/a1b2c3d4e5f6 policies):

* ``convoy:<trip id>:<epoch>`` - live GPS. ``epoch`` is ``trips.realtime_epoch``;
  it changes when a member is removed so their open subscription stops
  receiving anything new.
* ``sos-alerts:<trip id>`` - SOS lifecycle signals (alert id and status only).
* ``trip-lifecycle:<trip id>`` - "something about this trip changed; refetch".

On databases without Supabase Realtime (SQLite tests, plain PostgreSQL CI)
publishing is a no-op. Tests capture messages by replacing ``_send``.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

_SEND_SIGNATURE = "realtime.send(jsonb,text,text,boolean)"
_availability: dict[str, bool] = {}


def convoy_topic(trip_id: int, epoch: int) -> str:
    return f"convoy:{int(trip_id)}:{int(epoch)}"


def sos_topic(trip_id: int) -> str:
    return f"sos-alerts:{int(trip_id)}"


def lifecycle_topic(trip_id: int) -> str:
    return f"trip-lifecycle:{int(trip_id)}"


def _realtime_available(db: Session) -> bool:
    bind = db.get_bind()
    if bind.dialect.name != "postgresql":
        return False
    key = bind.url.render_as_string(hide_password=True)
    if key not in _availability:
        _availability[key] = db.execute(
            text("SELECT to_regprocedure(:signature) IS NOT NULL"), {"signature": _SEND_SIGNATURE}
        ).scalar_one()
    return _availability[key]


def _send(db: Session, topic: str, event: str, payload: dict[str, Any]) -> None:
    if not _realtime_available(db):
        return
    # A savepoint keeps a Realtime failure from aborting the caller's transaction.
    try:
        with db.begin_nested():
            db.execute(
                text("SELECT realtime.send(CAST(:payload AS jsonb), :event, :topic, true)"),
                {"payload": json.dumps(payload, default=str), "event": event, "topic": topic},
            )
    except Exception as exc:  # noqa: BLE001 - delivery is best-effort; data is already safe
        logger.error("Realtime publish failed for %s/%s: %s", topic, event, type(exc).__name__)


def publish(db: Session, topic: str, event: str, payload: dict[str, Any]) -> None:
    """Queue a private broadcast that is delivered when the current transaction commits."""
    _send(db, topic, event, payload)


def publish_trip_changed(db: Session, trip_id: int, reason: str) -> None:
    """Tell members to refetch a trip. Carries no trip data, only what kind of change."""
    publish(db, lifecycle_topic(trip_id), "trip_changed", {"trip_id": int(trip_id), "reason": reason})
