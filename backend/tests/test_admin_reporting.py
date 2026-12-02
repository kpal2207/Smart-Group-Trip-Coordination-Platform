"""Tests for admin reporting backend, authorization, query timing, and coordinate privacy."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import time

import pytest
from sqlalchemy import event

from app.models.expense import Expense, ExpenseStatus
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import MemberRole, RSVPStatus, Trip, TripMember, TripStatus
from app.models.user import User
from app.services.auth import create_access_token, hash_password


ADMIN_ENDPOINTS = [
    "/admin/reports/overview",
    "/admin/reports/active-trips",
    "/admin/reports/group-sizes",
    "/admin/reports/sos",
    "/admin/reports/expenses",
    "/admin/reports/trips",
]

FORBIDDEN_COORDINATE_KEYS = {
    "latitude",
    "longitude",
    "lat",
    "lng",
    "meeting_point_lat",
    "meeting_point_lng",
}


def _collect_keys_and_numbers(payload) -> tuple[set[str], list[float]]:
    keys: set[str] = set()
    numbers: list[float] = []
    if isinstance(payload, dict):
        for k, v in payload.items():
            keys.add(str(k).lower())
            sub_k, sub_n = _collect_keys_and_numbers(v)
            keys.update(sub_k)
            numbers.extend(sub_n)
    elif isinstance(payload, list):
        for item in payload:
            sub_k, sub_n = _collect_keys_and_numbers(item)
            keys.update(sub_k)
            numbers.extend(sub_n)
    elif isinstance(payload, (int, float)) and not isinstance(payload, bool):
        numbers.append(float(payload))
    return keys, numbers


@pytest.fixture
def admin_user(db):
    user = User(
        name="Admin User",
        email="admin@example.com",
        password_hash=hash_password("Admin1234!"),
        is_admin=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def admin_auth_header(client, admin_user):
    response = client.post(
        "/auth/login",
        json={"email": "admin@example.com", "password": "Admin1234!"},
    )
    assert response.status_code == 200
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def seeded_reporting_data(db, test_user, second_user, admin_user):
    third_user = User(
        name="Third User",
        email="third@example.com",
        password_hash=hash_password("Test1234!"),
        is_admin=False,
    )
    db.add(third_user)
    db.commit()
    db.refresh(third_user)

    today = datetime.now(timezone.utc).date()

    # Trip 1: active, 3 members, 2 SOS (1 active, 1 resolved), 2 expenses (USD 150.00)
    trip1 = Trip(
        title="Mountain Expedition",
        destination="Manali",
        start_date=today + timedelta(days=1),
        end_date=today + timedelta(days=7),
        host_id=test_user.id,
        trip_code="MNT12345",
        trip_status=TripStatus.active.value,
        meeting_point_name="Base Camp",
        meeting_point_lat=Decimal("32.24318700"),
        meeting_point_lng=Decimal("77.18917600"),
    )
    # Trip 2: active, 2 members, 1 SOS (cancelled), 1 expense (EUR 80.50)
    trip2 = Trip(
        title="Coastal Drive",
        destination="Goa",
        start_date=today + timedelta(days=10),
        end_date=today + timedelta(days=14),
        host_id=second_user.id,
        trip_code="CST12345",
        trip_status=TripStatus.active.value,
    )
    # Trip 3: ended, 1 member, 0 SOS, 1 expense (USD 45.25)
    trip3 = Trip(
        title="City Tour",
        destination="Jaipur",
        start_date=today - timedelta(days=10),
        end_date=today - timedelta(days=7),
        host_id=test_user.id,
        trip_code="CTY12345",
        trip_status=TripStatus.ended.value,
    )
    db.add_all([trip1, trip2, trip3])
    db.commit()
    db.refresh(trip1)
    db.refresh(trip2)
    db.refresh(trip3)

    members = [
        TripMember(trip_id=trip1.id, user_id=test_user.id, role=MemberRole.host, rsvp_status=RSVPStatus.going),
        TripMember(trip_id=trip1.id, user_id=second_user.id, role=MemberRole.member, rsvp_status=RSVPStatus.going),
        TripMember(trip_id=trip1.id, user_id=third_user.id, role=MemberRole.member, rsvp_status=RSVPStatus.maybe),
        TripMember(trip_id=trip2.id, user_id=second_user.id, role=MemberRole.host, rsvp_status=RSVPStatus.going),
        TripMember(trip_id=trip2.id, user_id=third_user.id, role=MemberRole.member, rsvp_status=RSVPStatus.pending),
        TripMember(trip_id=trip3.id, user_id=test_user.id, role=MemberRole.host, rsvp_status=RSVPStatus.going),
    ]
    db.add_all(members)

    sos_alerts = [
        SOSAlert(
            trip_id=trip1.id,
            user_id=second_user.id,
            status=SOSStatus.active,
            latitude=32.24991234,
            longitude=77.19112233,
            message="Flat tire near pass",
        ),
        SOSAlert(
            trip_id=trip1.id,
            user_id=third_user.id,
            status=SOSStatus.resolved,
            latitude=32.25551122,
            longitude=77.19993344,
            message="Resolved earlier",
        ),
        SOSAlert(
            trip_id=trip2.id,
            user_id=third_user.id,
            status=SOSStatus.cancelled,
            latitude=15.29932650,
            longitude=74.12399600,
            message="False alarm",
        ),
    ]
    db.add_all(sos_alerts)

    expenses = [
        Expense(
            trip_id=trip1.id,
            payer_id=test_user.id,
            title="Fuel",
            amount=Decimal("100.00"),
            currency="USD",
            status=ExpenseStatus.accepted,
        ),
        Expense(
            trip_id=trip1.id,
            payer_id=second_user.id,
            title="Dinner",
            amount=Decimal("50.00"),
            currency="USD",
            status=ExpenseStatus.pending_review,
        ),
        Expense(
            trip_id=trip2.id,
            payer_id=second_user.id,
            title="Ferry",
            amount=Decimal("80.50"),
            currency="EUR",
            status=ExpenseStatus.accepted,
        ),
        Expense(
            trip_id=trip3.id,
            payer_id=test_user.id,
            title="Tickets",
            amount=Decimal("45.25"),
            currency="USD",
            status=ExpenseStatus.disputed,
        ),
    ]
    db.add_all(expenses)
    db.commit()

    return {
        "trips": [trip1, trip2, trip3],
        "sensitive_coords": [
            32.243187,
            77.189176,
            32.24991234,
            77.19112233,
            32.25551122,
            77.19993344,
            15.2993265,
            74.123996,
        ],
    }


def test_auth_me_exposes_is_admin(client, auth_header, admin_auth_header):
    regular_me = client.get("/auth/me", headers=auth_header)
    assert regular_me.status_code == 200
    assert regular_me.json()["is_admin"] is False

    admin_me = client.get("/auth/me", headers=admin_auth_header)
    assert admin_me.status_code == 200
    assert admin_me.json()["is_admin"] is True


@pytest.mark.parametrize("endpoint", ADMIN_ENDPOINTS)
def test_admin_endpoints_require_authentication_and_admin_role(
    client, auth_header, admin_auth_header, endpoint
):
    unauth_resp = client.get(endpoint)
    assert unauth_resp.status_code == 401

    non_admin_resp = client.get(endpoint, headers=auth_header)
    assert non_admin_resp.status_code == 403
    assert non_admin_resp.json()["detail"] == "Admin privileges required"

    admin_resp = client.get(endpoint, headers=admin_auth_header)
    assert admin_resp.status_code == 200


def test_admin_reporting_known_aggregates(client, admin_auth_header, seeded_reporting_data):
    overview = client.get("/admin/reports/overview", headers=admin_auth_header).json()
    assert overview["total_users_count"] == 4
    assert overview["active_trips_count"] == 2
    assert overview["ended_trips_count"] == 1
    assert overview["total_trips_count"] == 3

    assert overview["group_sizes"] == {
        "total_trips": 3,
        "total_memberships": 6,
        "average_group_size": 2.0,
        "min_group_size": 1,
        "max_group_size": 3,
    }

    assert overview["sos_counts"] == {
        "total": 3,
        "active": 1,
        "resolved": 1,
        "cancelled": 1,
    }

    exp = overview["expense_volume"]
    assert exp["total_expenses_count"] == 4
    assert exp["by_currency"] == [
        {"currency": "EUR", "expense_count": 1, "total_amount": 80.5},
        {"currency": "USD", "expense_count": 3, "total_amount": 195.25},
    ]
    by_status = {entry["status"]: entry for entry in exp["by_status"]}
    assert by_status["accepted"] == {
        "status": "accepted",
        "expense_count": 2,
        "total_amount": None,
        "by_currency": [
            {"currency": "EUR", "expense_count": 1, "total_amount": 80.5},
            {"currency": "USD", "expense_count": 1, "total_amount": 100.0},
        ],
    }
    assert by_status["pending_review"]["total_amount"] == 50.0

    active_trips = client.get("/admin/reports/active-trips", headers=admin_auth_header).json()
    assert active_trips["active_trips_count"] == 2
    assert len(active_trips["trips"]) == 2
    assert [t["title"] for t in active_trips["trips"]] == ["Mountain Expedition", "Coastal Drive"]

    group_sizes = client.get("/admin/reports/group-sizes", headers=admin_auth_header).json()
    assert group_sizes["summary"]["average_group_size"] == 2.0
    assert group_sizes["trips"][0]["member_count"] == 3
    assert group_sizes["trips"][0]["going_count"] == 2

    sos = client.get("/admin/reports/sos", headers=admin_auth_header).json()
    assert sos["summary"]["active"] == 1
    assert sos["trips"][0]["active"] == 1
    assert sos["trips"][0]["resolved"] == 1

    expenses = client.get("/admin/reports/expenses", headers=admin_auth_header).json()
    assert expenses["summary"]["total_expenses_count"] == 4
    assert expenses["trips"][0]["expense_count"] == 2

    trips = client.get("/admin/reports/trips?status=active", headers=admin_auth_header).json()
    assert len(trips) == 2
    assert trips[0]["sos_total_count"] == 2
    assert trips[0]["sos_active_count"] == 1


@pytest.mark.parametrize("endpoint", ADMIN_ENDPOINTS)
def test_admin_reporting_never_exposes_coordinates(
    client, admin_auth_header, seeded_reporting_data, endpoint
):
    response = client.get(endpoint, headers=admin_auth_header)
    assert response.status_code == 200
    payload = response.json()

    keys, numbers = _collect_keys_and_numbers(payload)
    assert keys.isdisjoint(FORBIDDEN_COORDINATE_KEYS)

    for coord in seeded_reporting_data["sensitive_coords"]:
        assert all(abs(num - coord) > 1e-4 for num in numbers)


def test_admin_reporting_query_count_and_timing(
    client, db, admin_auth_header, seeded_reporting_data
):
    # Add extra trips/members to verify queries remain bounded (no N+1)
    host = db.query(User).filter(User.email == "test@example.com").first()
    for idx in range(10):
        trip = Trip(
            title=f"Extra Trip {idx}",
            destination="Shimla",
            start_date=date(2026, 7, 1),
            end_date=date(2026, 7, 4),
            host_id=host.id,
            trip_code=f"EXT{idx:05d}",
            trip_status=TripStatus.active.value,
        )
        db.add(trip)
    db.commit()

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", count_queries)
    try:
        start = time.perf_counter()
        overview_resp = client.get("/admin/reports/overview", headers=admin_auth_header)
        trips_resp = client.get("/admin/reports/trips", headers=admin_auth_header)
        elapsed = time.perf_counter() - start
    finally:
        event.remove(engine, "before_cursor_execute", count_queries)

    assert overview_resp.status_code == 200
    assert trips_resp.status_code == 200
    assert elapsed < 1.0
    # Auth lookup (x2) + bounded aggregate queries (<= 10 total across both calls)
    assert query_count <= 12


def test_user_metadata_email_cannot_grant_admin_access(client, admin_user, test_user):
    # Case 1: UUID sub + mutable user_metadata.email pointing to admin account, no top-level email
    spoofed_token = create_access_token(
        data={
            "sub": "11111111-2222-3333-4444-555555555555",
            "user_metadata": {"email": admin_user.email},
        }
    )
    for endpoint in ADMIN_ENDPOINTS:
        resp = client.get(endpoint, headers={"Authorization": f"Bearer {spoofed_token}"})
        assert resp.status_code == 403

    # Case 2: Non-admin top-level email + mutable user_metadata.email pointing to admin account
    mismatched_token = create_access_token(
        data={
            "sub": "11111111-2222-3333-4444-555555555555",
            "email": test_user.email,
            "user_metadata": {"email": admin_user.email},
        }
    )
    resp = client.get(
        "/admin/reports/overview",
        headers={"Authorization": f"Bearer {mismatched_token}"},
    )
    assert resp.status_code == 403

    # Case 3: Legitimate Supabase-style admin token with verified top-level email succeeds
    legit_admin_token = create_access_token(
        data={
            "sub": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            "email": admin_user.email,
        }
    )
    ok_resp = client.get(
        "/admin/reports/overview",
        headers={"Authorization": f"Bearer {legit_admin_token}"},
    )
    assert ok_resp.status_code == 200


def test_admin_reports_respect_scheduled_end_date_lifecycle_rule(
    client, db, admin_auth_header, seeded_reporting_data
):
    today = datetime.now(timezone.utc).date()
    host = db.query(User).filter(User.email == "test@example.com").first()

    # Stored trip_status is still 'active', but end_date is in the past
    past_due_trip = Trip(
        title="Overdue Active Status Trip",
        destination="Udaipur",
        start_date=today - timedelta(days=5),
        end_date=today - timedelta(days=1),
        host_id=host.id,
        trip_code="DUE12345",
        trip_status=TripStatus.active.value,
    )
    db.add(past_due_trip)
    db.commit()
    db.refresh(past_due_trip)

    overview = client.get("/admin/reports/overview", headers=admin_auth_header).json()
    assert overview["active_trips_count"] == 2
    assert overview["ended_trips_count"] == 2
    assert overview["total_trips_count"] == 4

    active_report = client.get("/admin/reports/active-trips", headers=admin_auth_header).json()
    active_ids = {t["trip_id"] for t in active_report["trips"]}
    assert past_due_trip.id not in active_ids
    assert active_report["active_trips_count"] == 2
    assert active_report["ended_trips_count"] == 2

    active_filtered = client.get("/admin/reports/trips?status=active", headers=admin_auth_header).json()
    assert all(t["trip_id"] != past_due_trip.id for t in active_filtered)

    ended_filtered = client.get("/admin/reports/trips?status=ended", headers=admin_auth_header).json()
    ended_by_id = {t["trip_id"]: t for t in ended_filtered}
    assert past_due_trip.id in ended_by_id
    assert ended_by_id[past_due_trip.id]["trip_status"] == "ended"

