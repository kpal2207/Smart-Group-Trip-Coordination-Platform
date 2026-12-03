"""Verify the convoy staging seed script can be safely rerun on local SQLite."""

from datetime import datetime, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.models import ConvoyTelemetry, Trip, TripBooking, TripChecklistItem, TripPoll, TripPollVote, TripPost, TripTransport
from scripts.seed_convoy_data import LEGACY_PINGS, SEED_PINGS, TRIP_CODE, seed


def test_seed_script_is_idempotent_on_local_sqlite(tmp_path):
    database_path = tmp_path / "repeatable-seed.sqlite3"
    database_url = f"sqlite:///{database_path.as_posix()}"

    first_run = seed(db_url=database_url)
    engine = create_engine(database_url)
    with Session(engine) as db:
        trip = db.scalar(select(Trip).where(Trip.trip_code == TRIP_CODE))
        trip.title = "Ahmedabad → Goa Highway Sprint"
        trip.trip_status = "ended"
        _, latitude, longitude, speed, heading, ghost = LEGACY_PINGS[0]
        db.add(ConvoyTelemetry(trip_id=trip.id, user_id=trip.host_id, latitude=latitude, longitude=longitude,
                               speed_kmh=speed, heading=heading, is_ghost_mode=ghost,
                               recorded_at=datetime.now(timezone.utc)))
        db.add(ConvoyTelemetry(trip_id=trip.id, user_id=trip.host_id, latitude=16, longitude=74,
                               speed_kmh=0, is_ghost_mode=False, recorded_at=datetime.now(timezone.utc)))
        db.add(TripPost(trip_id=trip.id, author_id=trip.host_id, kind="chat", body="Message written by a tester"))
        db.commit()
    second_run = seed(db_url=database_url)

    for result in (first_run, second_run):
        assert result["users"] == 4
        assert result["trips"] == 1
        assert result["memberships"] == 4
        assert result["demo_telemetry"] == len(SEED_PINGS)
        assert result["ghost_pings"] == 1

    # A normal second run must preserve all seed pings rather than insert
    # duplicates or clear existing rehearsal telemetry.
    assert second_run["inserted_pings"] == 0
    assert second_run["preserved_pings"] == len(SEED_PINGS)

    with Session(engine) as db:
        trip = db.scalar(select(Trip).where(Trip.trip_code == TRIP_CODE))
        assert trip.title == "Goa Coastal Weekend"
        assert trip.trip_status == "active"
        pings = db.scalars(select(ConvoyTelemetry).filter_by(trip_id=trip.id)).all()
        assert len(pings) == len(SEED_PINGS) + 1
        assert sum(float(ping.latitude) < 16 for ping in pings) == len(SEED_PINGS)
        assert any(ping.latitude == 16 and ping.longitude == 74 for ping in pings)
        bookings = db.scalars(select(TripBooking).filter_by(trip_id=trip.id)).all()
        assert len(bookings) == 4
        assert {booking.category for booking in bookings} == {"lodging", "parking", "activity"}
        assert all(trip.start_date <= booking.start_date <= trip.end_date for booking in bookings)
        assert len(db.scalars(select(TripTransport).filter_by(trip_id=trip.id)).all()) == 1
        items = db.scalars(select(TripChecklistItem).filter_by(trip_id=trip.id)).all()
        assert len(items) == 8
        assert {item.kind for item in items} == {"packing", "task"}
        assert {item.completed for item in items} == {True, False}
        posts = db.scalars(select(TripPost).filter_by(trip_id=trip.id)).all()
        assert sum(post.kind == "chat" for post in posts) == 5
        assert sum(post.kind == "note" and post.body is not None for post in posts) == 2
        assert sum(post.url is not None for post in posts) == 2
        assert any(post.body == "Message written by a tester" for post in posts)
        polls = db.scalars(select(TripPoll).filter_by(trip_id=trip.id)).all()
        assert len(polls) == 2
        assert {poll.closed for poll in polls} == {True, False}
        for poll in polls:
            votes = db.scalars(select(TripPollVote).filter_by(poll_id=poll.id)).all()
            assert len(votes) == 4
            assert all(0 <= vote.option_index < len(poll.options) for vote in votes)
    engine.dispose()
