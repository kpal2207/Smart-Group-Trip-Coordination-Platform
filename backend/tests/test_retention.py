from datetime import datetime, timedelta, timezone
import logging

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import database
from app.models.convoy_telemetry import ConvoyTelemetry
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import Trip, TripStatus
from app.services.retention import clean_ended_trip_data
from scripts.cleanup_ended_trip_data import main


NOW = datetime(2026, 12, 2, 12, tzinfo=timezone.utc)
CUTOFF = NOW - timedelta(days=30)
OLD = CUTOFF - timedelta(seconds=1)


def seed_retention_rows(db, user_id, cutoff=CUTOFF):
    ended = Trip(
        title="Ended trip", destination="Goa", host_id=user_id, trip_code="RETEND01",
        start_date=OLD.date(), end_date=NOW.date(), trip_status=TripStatus.ended.value,
    )
    active = Trip(
        title="Active trip", destination="Goa", host_id=user_id, trip_code="RETACT01",
        start_date=OLD.date(), end_date=OLD.date(), trip_status=TripStatus.active.value,
    )
    db.add_all([ended, active])
    db.flush()
    pings = [
        ConvoyTelemetry(
            trip_id=trip.id, user_id=user_id, latitude=22.3, longitude=73.2,
            speed_kmh=40, recorded_at=recorded_at,
        )
        for trip, recorded_at in (
            (ended, cutoff - timedelta(days=1)), (ended, cutoff), (ended, cutoff + timedelta(days=1)),
            (active, cutoff - timedelta(days=1)),
        )
    ]
    alerts = [
        SOSAlert(
            trip_id=trip.id, user_id=user_id, status=status, resolved_at=closed_at,
            created_at=OLD - timedelta(days=1),
        )
        for trip, status, closed_at in (
            (ended, SOSStatus.resolved, cutoff - timedelta(days=1)),
            (ended, SOSStatus.cancelled, cutoff - timedelta(days=1)),
            (ended, SOSStatus.active, cutoff - timedelta(days=1)),
            (ended, SOSStatus.resolved, cutoff),
            (ended, SOSStatus.resolved, cutoff + timedelta(days=1)),
            (ended, SOSStatus.cancelled, None),
            (active, SOSStatus.cancelled, cutoff - timedelta(days=1)),
        )
    ]
    db.add_all([*pings, *alerts])
    db.flush()
    ping_ids = [ping.id for ping in pings]
    alert_ids = [alert.id for alert in alerts]
    db.commit()
    return ping_ids, alert_ids


def test_dry_run_and_cleanup_preserve_active_trips_and_nonexpired_rows(db, test_user, caplog):
    ping_ids, alert_ids = seed_retention_rows(db, test_user.id)
    with caplog.at_level(logging.INFO, logger="app.services.retention"):
        preview = clean_ended_trip_data(db, 30, dry_run=True, now=NOW)
        with db.begin():
            assert set(db.scalars(select(ConvoyTelemetry.id))) == set(ping_ids)
            assert set(db.scalars(select(SOSAlert.id))) == set(alert_ids)
        result = clean_ended_trip_data(db, 30, now=NOW)
        repeat = clean_ended_trip_data(db, 30, now=NOW)

    assert preview.cutoff == result.cutoff == CUTOFF
    assert preview.dry_run and not result.dry_run
    assert (preview.telemetry_count, preview.sos_count) == (1, 2)
    assert (result.telemetry_count, result.sos_count) == (1, 2)
    assert (repeat.telemetry_count, repeat.sos_count) == (0, 0)
    assert set(db.scalars(select(ConvoyTelemetry.id))) == set(ping_ids[1:])
    assert set(db.scalars(select(SOSAlert.id))) == set(alert_ids[2:])
    assert len(db.scalars(select(Trip.id)).all()) == 2
    assert "Retention count query table=convoy_telemetry rows=1 elapsed_ms=" in caplog.text
    assert "Retention delete query table=sos_alerts rows=2 elapsed_ms=" in caplog.text
    assert "Retention completed dry_run=False" in caplog.text


def test_cleanup_rolls_back_telemetry_if_sos_cleanup_fails(db, test_user, monkeypatch):
    ping_ids, alert_ids = seed_retention_rows(db, test_user.id)
    execute = db.execute

    def fail_sos_delete(statement, *args, **kwargs):
        if statement.is_delete and statement.table.name == "sos_alerts":
            raise RuntimeError("test query failure")
        return execute(statement, *args, **kwargs)

    monkeypatch.setattr(db, "execute", fail_sos_delete)
    with pytest.raises(RuntimeError, match="test query failure"):
        clean_ended_trip_data(db, 30, now=NOW)

    assert set(db.scalars(select(ConvoyTelemetry.id))) == set(ping_ids)
    assert set(db.scalars(select(SOSAlert.id))) == set(alert_ids)


@pytest.mark.parametrize("days", [0, -1, 10**12])
def test_cleanup_rejects_invalid_retention_days(db, days):
    with pytest.raises(ValueError, match="RETENTION_DAYS"):
        clean_ended_trip_data(db, days, now=NOW)


def test_cli_applies_environment_retention_and_supports_dry_run(db, test_user, monkeypatch):
    cutoff = datetime.now(timezone.utc) - timedelta(days=10, minutes=5)
    ping_ids, alert_ids = seed_retention_rows(db, test_user.id, cutoff=cutoff)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=db.get_bind()))
    monkeypatch.setenv("RETENTION_DAYS", "10")

    assert main(["--dry-run"]) == 0
    with db.begin():
        assert set(db.scalars(select(ConvoyTelemetry.id))) == set(ping_ids)
        assert set(db.scalars(select(SOSAlert.id))) == set(alert_ids)

    assert main([]) == 0
    assert set(db.scalars(select(ConvoyTelemetry.id))) == set(ping_ids[2:])
    assert set(db.scalars(select(SOSAlert.id))) == set(alert_ids[2:]) - {alert_ids[3]}


def test_cli_rejects_invalid_environment_retention(monkeypatch, capsys):
    monkeypatch.setenv("RETENTION_DAYS", "invalid")
    with pytest.raises(SystemExit, match="2"):
        main(["--dry-run"])
    assert "RETENTION_DAYS must be a positive integer" in capsys.readouterr().err


def test_cleanup_requires_its_own_transaction(db):
    with db.begin():
        with pytest.raises(RuntimeError, match="no active transaction"):
            clean_ended_trip_data(db, 30, dry_run=True, now=NOW)
        assert db.in_transaction()
