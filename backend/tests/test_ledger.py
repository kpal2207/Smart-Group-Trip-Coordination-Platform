"""Unit tests for the expense ledger: balances, debt simplification, settlements and nudges.

Data is written directly to the test database so each case controls the exact
amounts. "Unbalanced" cases recreate trips where a member with a balance was
removed before removal was blocked (pull request #96).
"""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.expense import Expense, ExpenseSplit, Notification, TripSettlementState, TripSettlementStatus
from app.models.trip import MemberRole, Trip, TripMember
from app.models.user import User
from app.schemas.expense import SettlementCreate
from app.services.expense import (
    calculate_balances_and_simplify_debt,
    get_trip_ledger_dashboard,
    record_settlement_payment,
    send_host_payment_nudges,
)

D = Decimal


@pytest.fixture
def people(db):
    users = {}
    for key in ("ana", "ben", "cai", "dev", "out"):
        user = User(name=key.title(), email=f"{key}@ledger.test", password_hash="x")
        db.add(user)
        users[key] = user
    db.flush()
    return users


def _trip(db, host, members, code, title="Ledger Trip"):
    today = date.today()
    trip = Trip(title=title, destination="Goa", start_date=today, end_date=today + timedelta(days=3),
                host_id=host.id, trip_code=code)
    db.add(trip)
    db.flush()
    for user in members:
        db.add(TripMember(trip_id=trip.id, user_id=user.id,
                          role=MemberRole.host if user.id == host.id else MemberRole.member))
    db.flush()
    return trip


@pytest.fixture
def trip(db, people):
    p = people
    main = _trip(db, p["ana"], [p["ana"], p["ben"], p["cai"], p["dev"]], "LEDGER01")
    # A second trip whose member must never appear in, or be notified by, the first one.
    other = _trip(db, p["out"], [p["out"]], "LEDGER02", title="Other Trip")
    _expense(db, other, p["out"], "9.00", {p["out"]: "9.00"})
    db.commit()
    return main


def _expense(db, trip, payer, amount, shares, currency="INR"):
    expense = Expense(trip_id=trip.id, payer_id=payer.id, title="Cost", amount=D(amount), currency=currency)
    db.add(expense)
    db.flush()
    for user, share in shares.items():
        db.add(ExpenseSplit(expense_id=expense.id, user_id=user.id, share_amount=D(share)))
    db.flush()
    return expense


def _remove(db, trip, user):
    db.query(TripMember).filter_by(trip_id=trip.id, user_id=user.id).delete()
    db.commit()


def _transfers(items):
    return [(item.from_user_name, item.to_user_name, item.amount, item.currency) for item in items]


def _uneven(db, trip, p):
    # Dev pays 300 (Dev, Ben, Cai) and 60 (Dev, Ben); Ana pays 40 (Ana, Cai).
    _expense(db, trip, p["dev"], "300.00", {p["dev"]: "100.00", p["ben"]: "100.00", p["cai"]: "100.00"})
    _expense(db, trip, p["dev"], "60.00", {p["dev"]: "30.00", p["ben"]: "30.00"})
    _expense(db, trip, p["ana"], "40.00", {p["ana"]: "20.00", p["cai"]: "20.00"})
    db.commit()


# --- Balances and debt simplification --------------------------------------------------

def test_balances_add_every_expense_and_share_for_trip_members_only(db, trip, people):
    _uneven(db, trip, people)
    balances, _, pending, cleared = calculate_balances_and_simplify_debt(db, trip.id)
    by_name = {b.user_name: (b.total_paid, b.total_share, b.net_balance) for b in balances}
    assert by_name == {
        "Ana": (D("40.00"), D("20.00"), D("20.00")),
        "Ben": (D("0.00"), D("130.00"), D("-130.00")),
        "Cai": (D("0.00"), D("120.00"), D("-120.00")),
        "Dev": (D("360.00"), D("130.00"), D("230.00")),
    }
    assert pending == D("250.00")
    assert cleared is False


def test_largest_debts_are_matched_with_largest_credits_first(db, trip, people):
    _uneven(db, trip, people)
    _, transfers, _, _ = calculate_balances_and_simplify_debt(db, trip.id)
    assert _transfers(transfers) == [
        ("Ben", "Dev", D("130.00"), "INR"),
        ("Cai", "Dev", D("100.00"), "INR"),
        ("Cai", "Ana", D("20.00"), "INR"),
    ]


def test_settlements_count_towards_balances(db, trip, people):
    p = people
    _expense(db, trip, p["ana"], "100.00", {p["ana"]: "50.00", p["ben"]: "50.00"})
    db.commit()
    record_settlement_payment(db, trip.id, SettlementCreate(payee_id=p["ana"].id, amount=D("20.00")), p["ben"])
    balances, transfers, pending, cleared = calculate_balances_and_simplify_debt(db, trip.id)
    assert {b.user_name: b.net_balance for b in balances}["Ben"] == D("-30.00")
    assert _transfers(transfers) == [("Ben", "Ana", D("30.00"), "INR")]
    assert (pending, cleared) == (D("30.00"), False)


def test_a_fifty_paise_balance_still_appears_as_a_transfer(db, trip, people):
    p = people
    _expense(db, trip, p["ana"], "1.00", {p["ana"]: "0.50", p["ben"]: "0.50"})
    db.commit()
    _, transfers, pending, cleared = calculate_balances_and_simplify_debt(db, trip.id)
    assert _transfers(transfers) == [("Ben", "Ana", D("0.50"), "INR")]
    assert (pending, cleared) == (D("0.50"), False)


def test_ledger_with_a_removed_creditor_stops_without_error(db, trip, people):
    # Ana is owed 60, but Cai (who owed 30 of it) was removed before #96.
    p = people
    _expense(db, trip, p["ana"], "90.00", {p["ana"]: "30.00", p["ben"]: "30.00", p["cai"]: "30.00"})
    db.commit()
    _remove(db, trip, p["cai"])
    _, transfers, pending, cleared = calculate_balances_and_simplify_debt(db, trip.id)
    assert _transfers(transfers) == [("Ben", "Ana", D("30.00"), "INR")]
    assert (pending, cleared) == (D("30.00"), False)


def test_ledger_with_a_removed_payer_stops_without_error(db, trip, people):
    # Ben and Cai owe Ana, but Ana was removed before #96: nobody is left to pay.
    p = people
    _expense(db, trip, p["ana"], "90.00", {p["ana"]: "30.00", p["ben"]: "30.00", p["cai"]: "30.00"})
    db.commit()
    _remove(db, trip, p["ana"])
    _, transfers, pending, cleared = calculate_balances_and_simplify_debt(db, trip.id)
    assert transfers == []
    assert (pending, cleared) == (D("60.00"), False)


# --- Settlement payments ---------------------------------------------------------------

def test_paying_yourself_is_refused(db, trip, people):
    with pytest.raises(HTTPException) as caught:
        record_settlement_payment(db, trip.id, SettlementCreate(payee_id=people["ben"].id, amount=D("5.00")), people["ben"])
    assert (caught.value.status_code, caught.value.detail) == (400, "You cannot record a settlement payment to yourself.")


def test_paying_someone_outside_the_trip_is_refused(db, trip, people):
    with pytest.raises(HTTPException) as caught:
        record_settlement_payment(db, trip.id, SettlementCreate(payee_id=people["out"].id, amount=D("5.00")), people["ben"])
    assert (caught.value.status_code, caught.value.detail) == (400, "The payee is not a member of this trip.")


def test_partial_payment_notifies_only_the_payee(db, trip, people):
    p = people
    _uneven(db, trip, p)
    _, cleared, pending = record_settlement_payment(
        db, trip.id, SettlementCreate(payee_id=p["dev"].id, amount=D("100.00")), p["ben"])
    assert (cleared, pending) == (False, D("150.00"))
    notes = db.query(Notification).filter_by(trip_id=trip.id).all()
    assert [(n.user_id, n.notification_type, n.message) for n in notes] == [(
        p["dev"].id, "settlement_made",
        "Ben paid you INR 100.00. Pending trip balance remaining: INR 150.00.",
    )]


def test_final_payment_settles_the_trip_and_notifies_every_member(db, trip, people):
    p = people
    _expense(db, trip, p["ana"], "100.00", {p["ana"]: "50.00", p["ben"]: "50.00"})
    db.commit()
    _, cleared, pending = record_settlement_payment(
        db, trip.id, SettlementCreate(payee_id=p["ana"].id, amount=D("50.00")), p["ben"])
    assert (cleared, pending) == (True, D("0.00"))
    state = db.query(TripSettlementState).filter_by(trip_id=trip.id).one()
    assert state.status == TripSettlementStatus.settled
    assert state.settled_at is not None
    notes = db.query(Notification).filter_by(notification_type="trip_settled").all()
    assert sorted(n.user_id for n in notes) == sorted(p[k].id for k in ("ana", "ben", "cai", "dev"))
    assert {n.trip_id for n in notes} == {trip.id}
    assert {n.message for n in notes} == {
        "All balances cleared for trip 'Ledger Trip'! Settlement is complete and trip is marked finished."
    }


# --- Dashboard -------------------------------------------------------------------------

def test_dashboard_marks_only_the_host_as_host(db, trip, people):
    assert get_trip_ledger_dashboard(db, trip.id, people["ana"]).is_host is True
    assert get_trip_ledger_dashboard(db, trip.id, people["ben"]).is_host is False


# --- Payment nudges --------------------------------------------------------------------

def _nudges(db, trip):
    return [(n.user_id, n.message) for n in db.query(Notification).filter_by(
        trip_id=trip.id, notification_type="payment_nudge")]


def test_only_the_host_can_nudge(db, trip, people):
    with pytest.raises(HTTPException) as caught:
        send_host_payment_nudges(db, trip.id, people["ben"])
    assert (caught.value.status_code, caught.value.detail) == (403, "Only the trip host can send payment nudges to members.")


def test_nudges_are_closed_after_the_trip_ends(db, trip, people):
    trip.trip_status = "ended"
    db.commit()
    with pytest.raises(HTTPException) as caught:
        send_host_payment_nudges(db, trip.id, people["ana"])
    assert (caught.value.status_code, caught.value.detail) == (409, "This trip has ended. Payment reminders are closed.")


def test_no_nudges_when_everything_is_settled(db, trip, people):
    assert send_host_payment_nudges(db, trip.id, people["ana"]) == {
        "message": "All balances are settled. No members have pending payments to nudge.",
        "nudged_count": 0,
        "nudged_users": [],
    }
    assert _nudges(db, trip) == []


def test_no_nudges_when_only_credits_remain_after_a_removal(db, trip, people):
    # Ana is still owed money, but every debtor was removed before #96.
    p = people
    _expense(db, trip, p["ana"], "90.00", {p["ana"]: "30.00", p["ben"]: "30.00", p["cai"]: "30.00"})
    db.commit()
    _remove(db, trip, p["ben"])
    _remove(db, trip, p["cai"])
    result = send_host_payment_nudges(db, trip.id, p["ana"])
    assert result["message"] == "All balances are settled. No members have pending payments to nudge."
    assert _nudges(db, trip) == []


def test_a_debt_of_exactly_one_rupee_is_nudged(db, trip, people):
    p = people
    _expense(db, trip, p["ana"], "2.00", {p["ana"]: "1.00", p["ben"]: "1.00"})
    db.commit()
    result = send_host_payment_nudges(db, trip.id, p["ana"])
    assert result == {
        "message": "Successfully sent payment nudges to 1 member(s).",
        "nudged_count": 1,
        "nudged_users": ["Ben"],
    }
    assert _nudges(db, trip) == [(
        p["ben"].id,
        "Reminder from trip host Ana: You have an outstanding balance of INR 1.00 for trip 'Ledger Trip'. "
        "Please settle your pending balance.",
    )]
