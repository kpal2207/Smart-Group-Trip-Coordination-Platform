"""
Shared helpers for trip membership verification, settlement state, and member projections.
"""

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.dependencies.trip_access import require_trip, require_trip_member
from app.models.user import User
from app.models.trip import Trip, TripMember
from app.models.expense import TripSettlementState, TripSettlementStatus
from app.schemas.expense import TripMemberItem
from app.trip_lifecycle import require_trip_not_ended

EXPENSES_READ_ONLY_DETAIL = "This trip has ended. Expenses are read-only; you can still record settlement payments."


def get_trip_and_verify_membership(
    db: Session, trip_id: int, current_user: User, *, for_update: bool = False
) -> tuple[Trip, TripMember]:
    trip = require_trip(db, trip_id, for_update=for_update)
    membership = require_trip_member(
        db, trip_id, current_user.id, missing_detail="You are not a member of this trip."
    )
    return trip, membership


def require_trip_open_for_expense_changes(trip: Trip) -> None:
    """Ended trips keep their ledger, but new charges and split changes are closed."""
    require_trip_not_ended(trip, detail=EXPENSES_READ_ONLY_DETAIL)


def get_or_create_settlement_state(db: Session, trip_id: int) -> TripSettlementState:
    """
    Retrieve or initialize the TripSettlementState record for a trip.
    """
    state = db.query(TripSettlementState).filter(TripSettlementState.trip_id == trip_id).first()
    if not state:
        state = TripSettlementState(
            trip_id=trip_id,
            status=TripSettlementStatus.active
        )
        db.add(state)
        db.flush()
    return state


def get_trip_members_list(db: Session, trip_id: int) -> list[TripMemberItem]:
    """
    Retrieve all enrolled members of a trip with their profile details.
    """
    members = (
        db.query(TripMember, User)
        .join(User, TripMember.user_id == User.id)
        .filter(TripMember.trip_id == trip_id)
        .all()
    )
    return [
        TripMemberItem(
            id=tm.id,
            user_id=u.id,
            name=u.name,
            email=u.email,
            role=tm.role.value,
        )
        for tm, u in members
    ]


DEFAULT_LEDGER_CURRENCY = "USD"


def trip_ledger_currencies(db, trip_id: int) -> list[str]:
    """Currencies used by a trip's expenses, earliest first.

    A trip's balances are kept in one currency (set by its first expense);
    more than one means legacy data that cannot be netted correctly.
    """
    from app.models.expense import Expense

    rows = (
        db.query(Expense.currency)
        .filter(Expense.trip_id == trip_id)
        .order_by(Expense.created_at.asc(), Expense.id.asc())
        .all()
    )
    seen: list[str] = []
    for (currency,) in rows:
        code = (currency or DEFAULT_LEDGER_CURRENCY).upper()
        if code not in seen:
            seen.append(code)
    return seen


def require_single_ledger_currency(db: Session, trip_id: int) -> str:
    currencies = trip_ledger_currencies(db, trip_id)
    if len(currencies) > 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Settle payments and send reminders only after the trip's expenses use one currency.",
        )
    return currencies[0] if currencies else DEFAULT_LEDGER_CURRENCY
