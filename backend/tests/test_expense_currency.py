"""Regression: balances must never add amounts in different currencies."""

from datetime import date, timedelta

import pytest

from app.models.expense import Expense


@pytest.fixture
def trip(client, auth_header, auth_header_second):
    today = date.today()
    created = client.post("/trips/", headers=auth_header, json={
        "title": "Goa", "destination": "Goa", "start_date": today.isoformat(),
        "end_date": (today + timedelta(days=2)).isoformat(),
    }).json()
    client.post("/trips/join", headers=auth_header_second, json={"trip_code": created["trip_code"]})
    return created


def _add(client, headers, trip, payer_id, member_ids, amount, currency):
    return client.post(f"/trips/{trip['id']}/expenses", headers=headers, json={
        "title": "Item", "amount": amount, "currency": currency, "payer_id": payer_id, "member_ids": member_ids,
    })


def test_dashboard_reports_the_trip_currency_not_usd(client, auth_header, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    assert _add(client, auth_header, trip, test_user.id, ids, "1800.00", "inr").status_code == 201
    board = client.get(f"/trips/{trip['id']}/expenses/dashboard", headers=auth_header).json()
    assert board["currency"] == "INR" and board["mixed_currencies"] is False
    assert board["total_expenses"] in ("1800.00", "1800")
    assert [item["currency"] for item in board["who_owes_whom"]] == ["INR"]


def test_a_second_currency_is_refused_with_a_clear_message(client, auth_header, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    assert _add(client, auth_header, trip, test_user.id, ids, "1800.00", "INR").status_code == 201
    refused = _add(client, auth_header, trip, test_user.id, ids, "50.00", "USD")
    assert refused.status_code == 409
    assert "recorded in INR" in refused.json()["detail"]


def test_settlements_use_the_trip_currency(client, auth_header, auth_header_second, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    _add(client, auth_header, trip, test_user.id, ids, "1000.00", "EUR")
    paid = client.post(f"/trips/{trip['id']}/settlements", headers=auth_header_second,
                       json={"payee_id": test_user.id, "amount": "500.00"})
    assert paid.status_code in (200, 201), paid.text
    board = client.get(f"/trips/{trip['id']}/expenses/dashboard", headers=auth_header).json()
    assert {settlement["currency"] for settlement in board["settlements"]} == {"EUR"}


def test_legacy_mixed_currency_trips_are_flagged(client, db, auth_header, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    _add(client, auth_header, trip, test_user.id, ids, "100.00", "INR")
    legacy = db.query(Expense).first()
    db.add(Expense(trip_id=trip["id"], payer_id=test_user.id, title="Old", amount=legacy.amount,
                   currency="USD", category="Other", status=legacy.status))
    db.commit()
    board = client.get(f"/trips/{trip['id']}/expenses/dashboard", headers=auth_header).json()
    assert board["mixed_currencies"] is True and board["currency"] == "INR"
