from collections import defaultdict
import csv
from decimal import Decimal
from io import StringIO

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip_plan_editor
from app.models.costs import TripSpendingCap
from app.models.expense import Expense
from app.models.trip import Trip
from app.models.user import User
from app.schemas.costs import CategorySpending, CurrencyCode, CurrencySpending, SpendingCapInput
from app.services.expense.common import get_trip_and_verify_membership


router = APIRouter(prefix="/trips/{trip_id}/costs", tags=["Trip costs"])


@router.get("", response_model=list[CurrencySpending])
def category_spending(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    get_trip_and_verify_membership(db, trip_id, user)
    currency = func.upper(func.trim(Expense.currency))
    rows = db.execute(select(currency, Expense.category, func.sum(Expense.amount)).where(
        Expense.trip_id == trip_id,
    ).group_by(currency, Expense.category).order_by(currency, Expense.category))
    categories = defaultdict(list)
    for code, category, amount in rows:
        categories[code].append(CategorySpending(category=category, amount=amount))
    caps = {cap.currency: cap.amount for cap in db.scalars(select(TripSpendingCap).where(TripSpendingCap.trip_id == trip_id))}
    return [CurrencySpending(
        currency=code, recorded_total=sum((row.amount for row in categories[code]), Decimal("0.00")),
        spending_cap=caps.get(code), categories=categories[code],
    ) for code in sorted(categories.keys() | caps.keys())]


@router.put("/caps/{currency}", status_code=status.HTTP_204_NO_CONTENT)
def set_spending_cap(currency: CurrencyCode, payload: SpendingCapInput, trip: Trip = Depends(require_trip_plan_editor),
                     db: Session = Depends(get_db)):
    cap = db.get(TripSpendingCap, (trip.id, currency))
    if cap is None:
        cap = TripSpendingCap(trip_id=trip.id, currency=currency)
        db.add(cap)
    cap.amount = payload.amount
    db.commit()


@router.delete("/caps/{currency}", status_code=status.HTTP_204_NO_CONTENT)
def remove_spending_cap(currency: CurrencyCode, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    cap = db.get(TripSpendingCap, (trip.id, currency))
    if cap is not None:
        db.delete(cap)
        db.commit()


def _csv_text(value: str) -> str:
    if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")):
        return "'" + value
    return value


@router.get("/expenses.csv")
def export_expenses(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    get_trip_and_verify_membership(db, trip_id, user)
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Recorded at", "Title", "Category", "Currency", "Amount", "Status"])
    for expense in db.scalars(select(Expense).where(Expense.trip_id == trip_id).order_by(Expense.id)):
        writer.writerow([expense.created_at.isoformat(), _csv_text(expense.title), _csv_text(expense.category),
                         _csv_text(expense.currency), f"{expense.amount:.2f}", expense.status.value])
    return Response(output.getvalue().encode("utf-8-sig"), media_type="text/csv", headers={
        "Cache-Control": "private, no-store",
        "Content-Disposition": f'attachment; filename="trip-{trip_id}-expenses.csv"',
    })
