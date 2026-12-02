"""
Shared helpers for trip membership verification, settlement state, and member projections.
"""

from sqlalchemy.orm import Session

from app.dependencies.trip_access import require_trip, require_trip_member
from app.models.user import User
from app.models.trip import Trip, TripMember
from app.models.expense import TripSettlementState, TripSettlementStatus
from app.schemas.expense import TripMemberItem


def get_trip_and_verify_membership(db: Session, trip_id: int, current_user: User) -> tuple[Trip, TripMember]:
    trip = require_trip(db, trip_id)
    membership = require_trip_member(
        db, trip_id, current_user.id, missing_detail="You are not a member of this trip."
    )
    return trip, membership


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


def trip_ledger_currency(db, trip_id: int) -> str:
    currencies = trip_ledger_currencies(db, trip_id)
    return currencies[0] if currencies else DEFAULT_LEDGER_CURRENCY
