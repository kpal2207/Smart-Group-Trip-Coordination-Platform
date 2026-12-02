import csv
from datetime import date, timedelta
from decimal import Decimal
from io import StringIO

from app.models.costs import TripSpendingCap
from app.models.expense import Expense, ExpenseStatus
from app.models.trip import MemberRole, Trip, TripMember
from app.models.user import User


def _make_trip(db, host: User, *, ended: bool = False) -> Trip:
    trip = Trip(
        title="Budget test",
        description="",
        destination="Pune",
        start_date=date.today() + timedelta(days=2),
        end_date=date.today() + timedelta(days=5),
        host_id=host.id,
        trip_code=f"B{host.id:03d}{db.query(Trip).count():04d}"[-8:],
        trip_status="ended" if ended else "active",
    )
    db.add(trip)
    db.flush()
    db.add(TripMember(trip_id=trip.id, user_id=host.id, role=MemberRole.host))
    db.commit()
    return trip


def _add_expense(db, trip: Trip, payer: User, title: str, amount: str, currency: str, category: str):
    expense = Expense(
        trip_id=trip.id,
        payer_id=payer.id,
        title=title,
        amount=Decimal(amount),
        currency=currency,
        category=category,
        status=ExpenseStatus.accepted,
    )
    db.add(expense)
    db.commit()
    return expense


def test_spending_totals_group_by_currency_and_category(db, test_user, client, auth_header):
    trip = _make_trip(db, test_user)
    _add_expense(db, trip, test_user, "Lunch", "800.00", "INR", "Food")
    _add_expense(db, trip, test_user, "Dinner", "450.50", "inr", "Food")
    _add_expense(db, trip, test_user, "Taxi", "10.00", "USD", "Transport")
    db.add(TripSpendingCap(trip_id=trip.id, currency="EUR", amount=Decimal("500.00")))
    db.commit()

    response = client.get(f"/trips/{trip.id}/costs", headers=auth_header)

    assert response.status_code == 200
    data = {item["currency"]: item for item in response.json()}
    assert list(data) == ["EUR", "INR", "USD"]
    assert data["INR"]["recorded_total"] == "1250.50"
    assert data["INR"]["categories"] == [{"category": "Food", "amount": "1250.50"}]
    assert data["USD"]["recorded_total"] == "10.00"
    assert data["EUR"]["recorded_total"] == "0.00"
    assert data["EUR"]["spending_cap"] == "500.00"


def test_host_can_set_and_remove_cap_but_non_host_cannot(db, test_user, second_user, client, auth_header, auth_header_second):
    trip = _make_trip(db, test_user)
    db.add(TripMember(trip_id=trip.id, user_id=second_user.id, role=MemberRole.member))
    db.commit()

    saved = client.put(f"/trips/{trip.id}/costs/caps/INR", headers=auth_header, json={"amount": "2500.00"})
    assert saved.status_code == 204
    assert db.get(TripSpendingCap, (trip.id, "INR")).amount == Decimal("2500.00")

    denied = client.put(f"/trips/{trip.id}/costs/caps/INR", headers=auth_header_second, json={"amount": "900.00"})
    assert denied.status_code == 403

    removed = client.delete(f"/trips/{trip.id}/costs/caps/INR", headers=auth_header)
    assert removed.status_code == 204
    assert db.get(TripSpendingCap, (trip.id, "INR")) is None


def test_cap_validation_and_trip_lifecycle(db, test_user, client, auth_header):
    trip = _make_trip(db, test_user)
    assert client.put(f"/trips/{trip.id}/costs/caps/INR", headers=auth_header, json={"amount": "0"}).status_code == 422
    assert client.put(f"/trips/{trip.id}/costs/caps/inr", headers=auth_header, json={"amount": "25"}).status_code == 422

    ended_trip = _make_trip(db, test_user, ended=True)
    response = client.put(f"/trips/{ended_trip.id}/costs/caps/INR", headers=auth_header, json={"amount": "25"})
    assert response.status_code == 409


def test_csv_export_escapes_formula_like_text(db, test_user, client, auth_header):
    trip = _make_trip(db, test_user)
    _add_expense(db, trip, test_user, "=HYPERLINK(\"https://example.test\")", "25.00", "INR", "@Dinner")

    response = client.get(f"/trips/{trip.id}/costs/expenses.csv", headers=auth_header)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["cache-control"] == "private, no-store"
    rows = list(csv.reader(StringIO(response.content.decode("utf-8-sig"))))
    assert rows[0] == ["Recorded at", "Title", "Category", "Currency", "Amount", "Status"]
    assert rows[1][1] == "'=HYPERLINK(\"https://example.test\")"
    assert rows[1][2] == "'@Dinner"
