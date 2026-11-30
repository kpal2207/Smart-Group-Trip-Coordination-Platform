"""Tests for percentage-based expense splits, host nudges, and trip lifecycle."""
from decimal import Decimal
import pytest
from datetime import date, timedelta
from app.models.user import User
from app.models.trip import Trip
from app.models.expense import Notification
from app.services.auth import hash_password, create_access_token


def _create_user(db, email, name):
    user = User(
        email=email,
        name=name,
        password_hash=hash_password("Password123!"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _auth_header(client, user):
    res = client.post("/auth/login", json={"email": user.email, "password": "Password123!"})
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def expense_fixture(db, client):
    host = _create_user(db, "host_p@example.com", "Host P")
    host_header = _auth_header(client, host)

    m1 = _create_user(db, "m1@example.com", "Member 1")
    m1_header = _auth_header(client, m1)

    m2 = _create_user(db, "m2@example.com", "Member 2")
    m2_header = _auth_header(client, m2)

    m3 = _create_user(db, "m3@example.com", "Member 3")
    m3_header = _auth_header(client, m3)

    outsider = _create_user(db, "out@example.com", "Outsider")
    outsider_header = _auth_header(client, outsider)

    res = client.post(
        "/trips/",
        json={
            "title": "Expense Test Trip",
            "destination": "Goa",
            "start_date": "2026-12-01",
            "end_date": "2026-12-10",
        },
        headers=host_header,
    )
    assert res.status_code == 201
    trip = res.json()
    code = trip["trip_code"]
    trip_id = trip["id"]

    client.post("/trips/join", json={"trip_code": code}, headers=m1_header)
    client.post("/trips/join", json={"trip_code": code}, headers=m2_header)
    client.post("/trips/join", json={"trip_code": code}, headers=m3_header)

    return {
        "host": host,
        "host_header": host_header,
        "m1": m1,
        "m1_header": m1_header,
        "m2": m2,
        "m2_header": m2_header,
        "m3": m3,
        "m3_header": m3_header,
        "outsider": outsider,
        "outsider_header": outsider_header,
        "trip_id": trip_id,
    }


def test_percentage_split_success_and_cent_precision(client, expense_fixture):
    f = expense_fixture
    # $100.00 split among 3 members: 33.34%, 33.33%, 33.33%
    payload = {
        "title": "Team Dinner",
        "amount": 100.00,
        "currency": "USD",
        "category": "Food & Dining",
        "payer_id": f["host"].id,
        "split_type": "percentage",
        "percentage_splits": [
            {"user_id": f["m1"].id, "percentage": 33.34},
            {"user_id": f["m2"].id, "percentage": 33.33},
            {"user_id": f["m3"].id, "percentage": 33.33},
        ],
    }
    res = client.post(f"/trips/{f['trip_id']}/expenses", json=payload, headers=f["host_header"])
    assert res.status_code == 201, res.text
    data = res.json()
    splits = data["splits"]
    assert len(splits) == 3

    # Exact decimal sum must equal 100.00 exactly
    total_split_amount = sum(Decimal(str(s["share_amount"])) for s in splits)
    assert total_split_amount == Decimal("100.00")

    # M1 has 33.34% -> $33.34, M2 has 33.33% -> $33.33, M3 has 33.33% -> $33.33
    split_map = {s["user_id"]: Decimal(str(s["share_amount"])) for s in splits}
    assert split_map[f["m1"].id] == Decimal("33.34")
    assert split_map[f["m2"].id] == Decimal("33.33")
    assert split_map[f["m3"].id] == Decimal("33.33")


def test_percentage_split_odd_rounding_deterministic(client, expense_fixture):
    f = expense_fixture
    # $10.00 split among 3 members: 33.33%, 33.33%, 33.34%
    payload = {
        "title": "Snacks",
        "amount": 10.00,
        "currency": "USD",
        "category": "Food & Dining",
        "payer_id": f["host"].id,
        "split_type": "percentage",
        "percentage_splits": [
            {"user_id": f["m1"].id, "percentage": 33.33},
            {"user_id": f["m2"].id, "percentage": 33.33},
            {"user_id": f["m3"].id, "percentage": 33.34},
        ],
    }
    res = client.post(f"/trips/{f['trip_id']}/expenses", json=payload, headers=f["host_header"])
    assert res.status_code == 201, res.text
    data = res.json()
    splits = data["splits"]
    total = sum(Decimal(str(s["share_amount"])) for s in splits)
    assert total == Decimal("10.00")


def test_percentage_split_rejects_non_100_percent(client, expense_fixture):
    f = expense_fixture
    payload = {
        "title": "Invalid Split",
        "amount": 100.00,
        "currency": "USD",
        "payer_id": f["host"].id,
        "split_type": "percentage",
        "percentage_splits": [
            {"user_id": f["m1"].id, "percentage": 50.00},
            {"user_id": f["m2"].id, "percentage": 40.00},
        ],
    }
    res = client.post(f"/trips/{f['trip_id']}/expenses", json=payload, headers=f["host_header"])
    assert res.status_code == 422


def test_percentage_split_rejects_non_member(client, expense_fixture):
    f = expense_fixture
    payload = {
        "title": "Outsider Split",
        "amount": 100.00,
        "currency": "USD",
        "payer_id": f["host"].id,
        "split_type": "percentage",
        "percentage_splits": [
            {"user_id": f["m1"].id, "percentage": 50.00},
            {"user_id": f["outsider"].id, "percentage": 50.00},
        ],
    }
    res = client.post(f"/trips/{f['trip_id']}/expenses", json=payload, headers=f["host_header"])
    assert res.status_code == 400
    assert "not a member" in res.json()["detail"].lower()


def test_host_payment_nudge_success_and_authorization(db, client, expense_fixture):
    f = expense_fixture
    # Add an expense where host pays and m1, m2 owe money
    client.post(
        f"/trips/{f['trip_id']}/expenses",
        json={
            "title": "Fuel & Tolls",
            "amount": 60.00,
            "currency": "USD",
            "payer_id": f["host"].id,
            "split_type": "equal",
            "member_ids": [f["host"].id, f["m1"].id, f["m2"].id],
        },
        headers=f["host_header"],
    )

    # 1. Non-host tries to nudge -> 403 Forbidden
    res_non_host = client.post(f"/trips/{f['trip_id']}/expenses/nudge", headers=f["m1_header"])
    assert res_non_host.status_code == 403
    assert "only the trip host" in res_non_host.json()["detail"].lower()

    # 2. Host sends nudges -> 200 OK
    res_host = client.post(f"/trips/{f['trip_id']}/expenses/nudge", headers=f["host_header"])
    assert res_host.status_code == 200
    nudge_data = res_host.json()
    assert nudge_data["nudged_count"] == 2
    assert "Member 1" in nudge_data["nudged_users"]
    assert "Member 2" in nudge_data["nudged_users"]
    assert "Member 3" not in nudge_data["nudged_users"]  # Member 3 owes nothing!

    # Verify notifications were saved in DB
    notifs = db.query(Notification).filter(Notification.trip_id == f["trip_id"]).all()
    nudge_notifs = [n for n in notifs if n.notification_type == "payment_nudge"]
    assert len(nudge_notifs) == 2
    assert {n.user_id for n in nudge_notifs} == {f["m1"].id, f["m2"].id}


def test_host_payment_nudge_zero_outstanding_balances(client, expense_fixture):
    f = expense_fixture
    # No expenses exist -> zero debt
    res = client.post(f"/trips/{f['trip_id']}/expenses/nudge", headers=f["host_header"])
    assert res.status_code == 200
    data = res.json()
    assert data["nudged_count"] == 0
    assert "no members" in data["message"].lower() or "settled" in data["message"].lower()


def test_ended_trip_telemetry_rejection(db, client, expense_fixture):
    f = expense_fixture
    # Create a trip whose end_date is in the past
    past_date = date.today() - timedelta(days=2)
    past_trip = Trip(
        title="Ended Trip",
        destination="Mumbai",
        start_date=past_date - timedelta(days=5),
        end_date=past_date,
        host_id=f["host"].id,
        trip_code="ENDED999",
    )
    db.add(past_trip)
    db.commit()
    db.refresh(past_trip)

    # Add host as member
    from app.models.trip import TripMember, MemberRole
    db.add(TripMember(trip_id=past_trip.id, user_id=f["host"].id, role=MemberRole.host))
    db.commit()

    # Submitting telemetry to an ended trip must return 400 Bad Request
    ping_payload = {
        "latitude": 18.9220,
        "longitude": 72.8347,
        "speed_kmh": 40.0,
        "heading": 90.0,
        "is_ghost_mode": False,
    }
    res = client.post(
        f"/trips/{past_trip.id}/telemetry",
        json=ping_payload,
        headers=f["host_header"],
    )
    assert res.status_code == 400
    assert "trip has ended" in res.json()["detail"].lower()
