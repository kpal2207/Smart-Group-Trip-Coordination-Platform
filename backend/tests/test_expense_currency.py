"""Regression: balances must never add amounts in different currencies."""

from datetime import date, timedelta
from decimal import Decimal

import pytest

from app.models.expense import Expense, ExpenseSplit, ExpenseStatus, Notification, Settlement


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


def test_legacy_mixed_expenses_hide_balances_and_block_payments_and_reminders(
    client, db, auth_header, auth_header_second, test_user, second_user, trip
):
    ids = [test_user.id, second_user.id]
    assert _add(client, auth_header, trip, test_user.id, ids, "200.00", "INR").status_code == 201
    legacy = Expense(trip_id=trip["id"], payer_id=test_user.id, title="Old", amount=Decimal("50"),
                     currency="USD", category="Other", status=ExpenseStatus.accepted)
    db.add(legacy)
    db.flush()
    db.add(ExpenseSplit(expense_id=legacy.id, user_id=second_user.id,
                        share_amount=Decimal("50"), is_accepted=True))
    db.commit()

    board = client.get(f"/trips/{trip['id']}/expenses/dashboard", headers=auth_header).json()
    assert board["mixed_currencies"] is True and board["currency"] == "INR"
    assert {expense["currency"] for expense in board["expenses"]} == {"INR", "USD"}
    assert board["total_expenses"] is None
    assert board["pending_balance_amount"] is None
    assert board["all_balances_cleared"] is False
    assert board["who_owes_whom"] == board["member_balances"] == []

    paid = client.post(f"/trips/{trip['id']}/settlements", headers=auth_header_second,
                       json={"payee_id": test_user.id, "amount": "150.00"})
    nudge = client.post(f"/trips/{trip['id']}/expenses/nudge", headers=auth_header)
    assert paid.status_code == nudge.status_code == 409
    assert db.query(Settlement).filter_by(trip_id=trip["id"]).count() == 0
    assert db.query(Notification).filter_by(trip_id=trip["id"], notification_type="payment_nudge").count() == 0


def test_payment_nudge_formats_the_expense_currency(client, db, auth_header, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    assert _add(client, auth_header, trip, test_user.id, ids, "200.00", "INR").status_code == 201
    response = client.post(f"/trips/{trip['id']}/expenses/nudge", headers=auth_header)
    assert response.status_code == 200
    nudge = db.query(Notification).filter_by(trip_id=trip["id"], notification_type="payment_nudge").one()
    assert "INR 100.00" in nudge.message


def test_custom_split_rejects_a_four_cent_shortfall(client, auth_header, test_user, second_user, trip):
    url = f"/trips/{trip['id']}/expenses"
    payload = {
        "title": "Fuel", "amount": "500.00", "payer_id": test_user.id, "split_type": "custom",
        "custom_splits": [
            {"user_id": test_user.id, "share_amount": "249.96"},
            {"user_id": second_user.id, "share_amount": "250.00"},
        ],
    }
    assert client.post(url, headers=auth_header, json=payload).status_code == 422
    payload["custom_splits"][0]["share_amount"] = "249.999"
    assert client.post(url, headers=auth_header, json=payload).status_code == 422
    payload["custom_splits"][0]["share_amount"] = "250.00"
    assert client.post(url, headers=auth_header, json=payload).status_code == 201


def test_settlement_leaves_a_one_cent_balance(client, auth_header, auth_header_second, test_user, second_user, trip):
    ids = [test_user.id, second_user.id]
    assert _add(client, auth_header, trip, test_user.id, ids, "1000.00", "INR").status_code == 201
    payments = f"/trips/{trip['id']}/settlements"
    dashboard = f"/trips/{trip['id']}/expenses/dashboard"
    payment = {"payee_id": test_user.id, "amount": "499.96"}
    assert client.post(payments, headers=auth_header_second, json=payment).status_code == 201
    board = client.get(dashboard, headers=auth_header).json()
    assert board["all_balances_cleared"] is False
    assert Decimal(board["pending_balance_amount"]) == Decimal("0.04")
    for amount, pending in (("0.03", Decimal("0.01")), ("0.01", Decimal("0.00"))):
        payment["amount"] = amount
        assert client.post(payments, headers=auth_header_second, json=payment).status_code == 201
        board = client.get(dashboard, headers=auth_header).json()
        assert board["all_balances_cleared"] == (pending == 0)
        assert Decimal(board["pending_balance_amount"]) == pending
