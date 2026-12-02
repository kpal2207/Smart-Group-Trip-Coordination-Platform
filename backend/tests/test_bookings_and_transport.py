"""Tests for manual trip bookings and transport records API."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.models.booking  # noqa: F401
import app.models.transport  # noqa: F401
from app.database import get_db
from app.models.trip import Trip


@pytest.fixture
def client(db):
    """Use the main app when routers are wired, or a standalone FastAPI app before integration."""
    from app.main import app as main_app
    from app.routers import auth, bookings, transports, trip

    registered_paths = {getattr(route, "path", "") for route in main_app.routes}
    if "/trips/{trip_id}/bookings" in registered_paths and "/trips/{trip_id}/transports" in registered_paths:
        target_app = main_app
    else:
        target_app = FastAPI()
        target_app.include_router(auth.router)
        target_app.include_router(trip.router)
        target_app.include_router(bookings.router)
        target_app.include_router(transports.router)

    def override_get_db():
        try:
            yield db
        finally:
            pass

    target_app.dependency_overrides[get_db] = override_get_db
    with TestClient(target_app) as test_client:
        yield test_client
    target_app.dependency_overrides.clear()


def _create_trip(client, headers, start, end):
    response = client.post(
        "/trips/",
        headers=headers,
        json={
            "title": "Coastline Convoy",
            "destination": "Goa",
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def active_trip(client, auth_header):
    start = datetime.now(timezone.utc).date()
    end = start + timedelta(days=2)
    trip = _create_trip(client, auth_header, start, end)
    return trip, start, end


def test_booking_crud_authorization_and_date_validation(
    client, auth_header, auth_header_second, active_trip
):
    trip, start, end = active_trip
    bookings_url = f"/trips/{trip['id']}/bookings"
    payload = {
        "title": "Harbor Hotel",
        "category": "lodging",
        "status": "confirmed",
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "local_time": "14:30",
        "confirmation": "HARBOR-1",
    }

    # Non-member cannot read or modify bookings.
    assert client.get(bookings_url, headers=auth_header_second).status_code == 404
    assert client.post(bookings_url, headers=auth_header_second, json=payload).status_code == 404

    # Non-host member can read, but cannot create, edit, or delete.
    assert client.post(
        "/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}
    ).status_code == 200
    assert client.get(bookings_url, headers=auth_header_second).json() == []
    assert client.post(bookings_url, headers=auth_header_second, json=payload).status_code == 403

    # Invalid date ranges and times are rejected.
    before_start = (start - timedelta(days=1)).isoformat()
    after_end = (end + timedelta(days=1)).isoformat()
    assert client.post(bookings_url, headers=auth_header, json={**payload, "start_date": before_start}).status_code == 422
    assert client.post(bookings_url, headers=auth_header, json={**payload, "end_date": after_end}).status_code == 422
    assert client.post(
        bookings_url,
        headers=auth_header,
        json={**payload, "start_date": end.isoformat(), "end_date": start.isoformat()},
    ).status_code == 422
    assert client.post(bookings_url, headers=auth_header, json={**payload, "local_time": "14:30:15"}).status_code == 422

    # Host can create, member can read, host can edit and delete.
    created = client.post(bookings_url, headers=auth_header, json=payload)
    assert created.status_code == 201, created.text
    booking = created.json()
    assert booking["title"] == "Harbor Hotel"
    assert booking["local_time"] == "14:30:00"
    assert "stop_id" not in booking
    assert client.get(bookings_url, headers=auth_header_second).json() == [booking]

    booking_url = f"{bookings_url}/{booking['id']}"
    updated_payload = {
        "title": "Harbor Hotel Annex",
        "category": "parking",
        "status": "cancelled",
        "start_date": start.isoformat(),
        "end_date": None,
        "local_time": None,
        "confirmation": "  ",
    }
    assert client.put(booking_url, headers=auth_header_second, json=updated_payload).status_code == 403
    assert client.delete(booking_url, headers=auth_header_second).status_code == 403

    updated = client.put(booking_url, headers=auth_header, json=updated_payload)
    assert updated.status_code == 200, updated.text
    assert updated.json()["status"] == "cancelled"
    assert updated.json()["confirmation"] is None

    # Cross-trip isolation.
    other_trip = _create_trip(client, auth_header, start, end)
    assert client.put(f"/trips/{other_trip['id']}/bookings/{booking['id']}", headers=auth_header, json=updated_payload).status_code == 404
    assert client.delete(f"/trips/{other_trip['id']}/bookings/{booking['id']}", headers=auth_header).status_code == 404

    assert client.delete(booking_url, headers=auth_header).status_code == 204
    assert client.get(bookings_url, headers=auth_header).json() == []


def test_booking_ordering_and_ended_trip_read_only(client, db, auth_header, active_trip):
    trip, start, end = active_trip
    bookings_url = f"/trips/{trip['id']}/bookings"

    late = client.post(
        bookings_url,
        headers=auth_header,
        json={"title": "Dinner", "category": "activity", "status": "planned", "start_date": end.isoformat(), "local_time": "19:00"},
    ).json()
    all_day = client.post(
        bookings_url,
        headers=auth_header,
        json={"title": "Villa", "category": "lodging", "status": "confirmed", "start_date": start.isoformat()},
    ).json()
    morning = client.post(
        bookings_url,
        headers=auth_header,
        json={"title": "Ferry Pier", "category": "parking", "status": "planned", "start_date": start.isoformat(), "local_time": "09:15"},
    ).json()

    ordered_ids = [item["id"] for item in client.get(bookings_url, headers=auth_header).json()]
    assert ordered_ids == [morning["id"], all_day["id"], late["id"]]

    # Ending the trip blocks writes while preserving reads.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert len(client.get(bookings_url, headers=auth_header).json()) == 3
    assert client.post(
        bookings_url,
        headers=auth_header,
        json={"title": "New", "category": "activity", "status": "planned", "start_date": start.isoformat()},
    ).status_code == 409
    assert client.put(
        f"{bookings_url}/{morning['id']}",
        headers=auth_header,
        json={"title": "Edited", "category": "parking", "status": "planned", "start_date": start.isoformat()},
    ).status_code == 409
    assert client.delete(f"{bookings_url}/{morning['id']}", headers=auth_header).status_code == 409

    # Scheduled past end_date also makes bookings read-only.
    past_trip = db.query(Trip).filter(Trip.id == trip["id"]).one()
    past_trip.trip_status = "active"
    past_trip.start_date = start - timedelta(days=5)
    past_trip.end_date = start - timedelta(days=3)
    db.commit()
    assert client.delete(f"{bookings_url}/{morning['id']}", headers=auth_header).status_code == 409


def test_transport_crud_timezone_validation_and_access_control(
    client, auth_header, auth_header_second, active_trip
):
    trip, start, end = active_trip
    transports_url = f"/trips/{trip['id']}/transports"
    payload = {
        "title": "Flight west",
        "category": "flight",
        "departure": f"{start}T12:00",
        "departure_zone": "Asia/Kolkata",
        "departure_place": "Goa",
        "arrival": f"{start}T08:00",
        "arrival_zone": "Europe/London",
        "arrival_place": "London",
    }

    # Non-member cannot read or mutate transport records.
    assert client.get(transports_url, headers=auth_header_second).status_code == 404
    assert client.post(transports_url, headers=auth_header_second, json=payload).status_code == 404

    # Cross-timezone chronological check allows earlier local clock time when UTC instant is later.
    created = client.post(transports_url, headers=auth_header, json=payload)
    assert created.status_code == 201, created.text
    record = created.json()
    assert record["departure"] == f"{start}T12:00:00"
    assert record["arrival_zone"] == "Europe/London"

    # Reject chronologically earlier arrival, invalid zone, and dates outside the trip.
    assert client.post(transports_url, headers=auth_header, json={**payload, "arrival": f"{start}T05:00"}).status_code == 422
    assert client.post(transports_url, headers=auth_header, json={**payload, "arrival_zone": "Unknown/Zone"}).status_code == 422
    invalid_day = (end + timedelta(days=1)).isoformat()
    assert client.post(transports_url, headers=auth_header, json={**payload, "arrival": f"{invalid_day}T08:00"}).status_code == 422

    # Member can read but cannot write.
    assert client.post(
        "/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}
    ).status_code == 200
    assert client.get(transports_url, headers=auth_header_second).json() == [record]

    record_url = f"{transports_url}/{record['id']}"
    assert client.put(record_url, headers=auth_header_second, json=payload).status_code == 403
    assert client.delete(record_url, headers=auth_header_second).status_code == 403

    # Host can update, cross-trip access is blocked, host can delete, ended trip blocks writes.
    updated = client.put(
        record_url,
        headers=auth_header,
        json={**payload, "title": "Morning service", "departure_place": "  ", "arrival_place": None},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["title"] == "Morning service"
    assert updated.json()["departure_place"] is None

    other_trip = _create_trip(client, auth_header, start, end)
    assert client.put(f"/trips/{other_trip['id']}/transports/{record['id']}", headers=auth_header, json=payload).status_code == 404
    assert client.delete(f"/trips/{other_trip['id']}/transports/{record['id']}", headers=auth_header).status_code == 404

    assert client.delete(record_url, headers=auth_header).status_code == 204
    assert client.get(transports_url, headers=auth_header).json() == []

    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(transports_url, headers=auth_header, json=payload).status_code == 409


def test_transport_rejects_dst_gap_or_ambiguous_local_time(client, auth_header):
    # 2027-03-14 02:30 does not exist in America/New_York (spring forward);
    # 2027-11-07 01:30 occurs twice in America/New_York (fall back).
    trip = _create_trip(
        client,
        auth_header,
        datetime(2027, 3, 13).date(),
        datetime(2027, 11, 8).date(),
    )
    transports_url = f"/trips/{trip['id']}/transports"

    spring_gap = {
        "title": "Spring flight",
        "category": "flight",
        "departure": "2027-03-14T02:30",
        "departure_zone": "America/New_York",
        "arrival": "2027-03-14T06:00",
        "arrival_zone": "America/New_York",
    }
    assert client.post(transports_url, headers=auth_header, json=spring_gap).status_code == 422

    fall_ambiguous = {
        "title": "Fall train",
        "category": "train",
        "departure": "2027-11-07T00:30",
        "departure_zone": "America/New_York",
        "arrival": "2027-11-07T01:30",
        "arrival_zone": "America/New_York",
    }
    assert client.post(transports_url, headers=auth_header, json=fall_ambiguous).status_code == 422
