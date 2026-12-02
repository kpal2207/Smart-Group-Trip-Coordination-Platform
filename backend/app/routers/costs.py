import csv
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from io import StringIO

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip, require_trip_host, require_trip_member
from app.models.costs import TripSpendingCap
from app.models.expense import Expense
from app.models.trip import Trip
from app.models.user import User
from app.schemas.costs import CategorySpending, CurrencyCode, CurrencySpending, SpendingCapInput
from app.services.expense.common import get_trip_and_verify_membership
from app.trip_lifecycle import trip_end_reason


router = APIRouter(prefix="/trips/{trip_id}/costs", tags=["Trip costs"])


def _currency_summary(rows, caps):
    by_currency = defaultdict(dict)
    for code, category, amount in rows:
        currency = code.strip().upper()
        by_currency[currency][category] = by_currency[currency].get(category, Decimal("0.00")) + Decimal(amount)

    return [
        CurrencySpending(
            currency=code,
            recorded_total=sum(by_currency[code].values(), Decimal("0.00")),
            spending_cap=caps.get(code),
            categories=[
                CategorySpending(category=category, amount=amount)
                for category, amount in sorted(by_currency[code].items())
            ],
        )
        for code in sorted(by_currency.keys() | caps.keys())
    ]


def _safe_csv_text(value: str) -> str:
    """Prevent spreadsheet applications from evaluating untrusted text as a formula."""
    if value.lstrip(" \t\r\n").startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _require_active_trip_host(
    trip_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Trip:
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_detail="You are not a member of this trip.")
    require_trip_host(trip, user.id, detail="Only the trip host can manage spending caps.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Spending caps cannot be changed after a trip ends.")
    return trip


@router.get("", response_model=list[CurrencySpending])
def get_trip_costs(
    trip_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    get_trip_and_verify_membership(db, trip_id, user)
    normalized_currency = func.upper(func.trim(Expense.currency))
    rows = db.execute(
        select(normalized_currency, Expense.category, func.sum(Expense.amount))
        .where(Expense.trip_id == trip_id)
        .group_by(normalized_currency, Expense.category)
    ).all()
    caps = {
        cap.currency: cap.amount
        for cap in db.scalars(select(TripSpendingCap).where(TripSpendingCap.trip_id == trip_id))
    }
    return _currency_summary(rows, caps)


@router.put("/caps/{currency}", status_code=status.HTTP_204_NO_CONTENT)
def set_spending_cap(
    currency: CurrencyCode,
    payload: SpendingCapInput,
    trip: Trip = Depends(_require_active_trip_host),
    db: Session = Depends(get_db),
):
    cap = db.get(TripSpendingCap, (trip.id, currency))
    if cap is None:
        cap = TripSpendingCap(trip_id=trip.id, currency=currency)
        db.add(cap)
    cap.amount = payload.amount
    db.commit()


@router.delete("/caps/{currency}", status_code=status.HTTP_204_NO_CONTENT)
def remove_spending_cap(
    currency: CurrencyCode,
    trip: Trip = Depends(_require_active_trip_host),
    db: Session = Depends(get_db),
):
    cap = db.get(TripSpendingCap, (trip.id, currency))
    if cap is not None:
        db.delete(cap)
        db.commit()


@router.get("/expenses.csv")
def export_trip_expenses(
    trip_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    get_trip_and_verify_membership(db, trip_id, user)
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Recorded at", "Title", "Category", "Currency", "Amount", "Status"])
    expenses = db.scalars(
        select(Expense).where(Expense.trip_id == trip_id).order_by(Expense.created_at, Expense.id)
    )
    for expense in expenses:
        writer.writerow([
            expense.created_at.isoformat(),
            _safe_csv_text(expense.title),
            _safe_csv_text(expense.category),
            _safe_csv_text(expense.currency),
            f"{expense.amount:.2f}",
            expense.status.value,
        ])
    return Response(
        output.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'attachment; filename="trip-{trip_id}-expenses.csv"',
        },
    )
