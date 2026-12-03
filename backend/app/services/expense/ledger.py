"""
Debt simplification algorithm ('Who Owes Whom'), settlement payments, and ledger dashboard.
"""

from decimal import Decimal
from datetime import datetime, timezone
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload
from fastapi import HTTPException, status

from app.dependencies.trip_access import require_trip_host
from app.trip_lifecycle import require_trip_not_ended, trip_has_ended
from app.models.user import User
from app.models.trip import TripMember
from app.models.expense import (
    Expense,
    ExpenseSplit,
    Dispute,
    Settlement,
    Notification,
    TripSettlementStatus,
)
from app.schemas.expense import (
    SettlementCreate,
    WhoOwesWhomItem,
    MemberBalanceItem,
    ExpenseResponse,
    SettlementResponse,
    TripLedgerDashboard,
)
from app.services.expense.common import (
    DEFAULT_LEDGER_CURRENCY,
    trip_ledger_currencies,
    require_single_ledger_currency,
    get_trip_and_verify_membership,
    get_or_create_settlement_state,
    get_trip_members_list,
)


def calculate_balances_and_simplify_debt(
    db: Session, trip_id: int, *, ledger_currency: str | None = None
) -> tuple[list[MemberBalanceItem], list[WhoOwesWhomItem], Decimal, bool]:
    """
    Calculates member balances and debt simplification ('Who Owes Whom').
    Matches activity diagram:
      Update 'WHO OWES WHOM' Dashboard
      Check: All balances cleared?
    """
    members = (
        db.query(TripMember, User)
        .join(User, TripMember.user_id == User.id)
        .filter(TripMember.trip_id == trip_id)
        .all()
    )

    if ledger_currency is None:
        ledger_currency = require_single_ledger_currency(db, trip_id)

    # Track paid and share for each user
    user_totals: dict[int, dict] = {
        u.id: {
            "user": u,
            "total_paid": Decimal("0.00"),
            "total_share": Decimal("0.00"),
        }
        for _, u in members
    }

    # 1. Tally from Expenses and Splits
    expenses = (
        db.query(Expense)
        .options(selectinload(Expense.splits))
        .filter(Expense.trip_id == trip_id)
        .all()
    )
    for exp in expenses:
        # Payer paid the expense
        if exp.payer_id in user_totals:
            user_totals[exp.payer_id]["total_paid"] += exp.amount

        # Each member incurred their split
        for s in exp.splits:
            if s.user_id in user_totals:
                user_totals[s.user_id]["total_share"] += s.share_amount

    # 2. Tally from Settlements (direct payments between members)
    settlements = db.query(Settlement).filter(Settlement.trip_id == trip_id).all()
    for st in settlements:
        if st.payer_id in user_totals:
            user_totals[st.payer_id]["total_paid"] += st.amount
        if st.payee_id in user_totals:
            user_totals[st.payee_id]["total_share"] += st.amount

    # Build MemberBalanceItem list
    member_balances: list[MemberBalanceItem] = []
    # For debt simplification: net_balance = total_paid - total_share
    # net > 0 means the member is owed money (creditor)
    # net < 0 means the member owes money (debtor)
    creditors: list[list] = []  # [[user_id, user_name, amount]]
    debtors: list[list] = []  # [[user_id, user_name, amount]]

    total_pending_debt = Decimal("0.00")

    for uid, data in user_totals.items():
        u: User = data["user"]
        paid = data["total_paid"]
        share = data["total_share"]
        net = paid - share

        member_balances.append(
            MemberBalanceItem(
                user_id=u.id,
                user_name=u.name,
                user_email=u.email,
                total_paid=paid,
                total_share=share,
                net_balance=net,
            )
        )

        if net > 0:
            creditors.append([u.id, u.name, net])
        elif net < 0:
            debtors.append([u.id, u.name, -net])
            total_pending_debt += -net

    # Debt Simplification Algorithm (Greedy matching)
    who_owes_whom: list[WhoOwesWhomItem] = []
    debtors.sort(key=lambda x: x[2], reverse=True)
    creditors.sort(key=lambda x: x[2], reverse=True)

    d_idx, c_idx = 0, 0
    while d_idx < len(debtors) and c_idx < len(creditors):
        debtor = debtors[d_idx]
        creditor = creditors[c_idx]

        amount = min(debtor[2], creditor[2])
        if amount > 0:
            who_owes_whom.append(
                WhoOwesWhomItem(
                    from_user_id=debtor[0],
                    from_user_name=debtor[1],
                    to_user_id=creditor[0],
                    to_user_name=creditor[1],
                    amount=amount,
                    currency=ledger_currency,
                )
            )

        debtor[2] -= amount
        creditor[2] -= amount

        if debtor[2] == 0:
            d_idx += 1
        if creditor[2] == 0:
            c_idx += 1

    all_balances_cleared = all(balance.net_balance == 0 for balance in member_balances)

    return member_balances, who_owes_whom, total_pending_debt, all_balances_cleared


def member_unsettled_balances(db: Session, trip_id: int, user_id: int) -> dict[str, Decimal]:
    """
    Return the member's non-zero net balance per currency (positive: the group
    owes them; negative: they owe the group), counted the same way as
    calculate_balances_and_simplify_debt. Used to stop a member with an open
    balance from being removed, which would leave the ledger unable to settle.
    """
    net: dict[str, Decimal] = {}

    def add(rows, sign: int) -> None:
        for currency, total in rows:
            if total is not None:
                net[currency] = net.get(currency, Decimal("0.00")) + sign * Decimal(total)

    add(
        db.query(Expense.currency, func.sum(Expense.amount))
        .filter(Expense.trip_id == trip_id, Expense.payer_id == user_id)
        .group_by(Expense.currency)
        .all(),
        1,
    )
    add(
        db.query(Expense.currency, func.sum(ExpenseSplit.share_amount))
        .join(ExpenseSplit, ExpenseSplit.expense_id == Expense.id)
        .filter(Expense.trip_id == trip_id, ExpenseSplit.user_id == user_id)
        .group_by(Expense.currency)
        .all(),
        -1,
    )
    add(
        db.query(Settlement.currency, func.sum(Settlement.amount))
        .filter(Settlement.trip_id == trip_id, Settlement.payer_id == user_id)
        .group_by(Settlement.currency)
        .all(),
        1,
    )
    add(
        db.query(Settlement.currency, func.sum(Settlement.amount))
        .filter(Settlement.trip_id == trip_id, Settlement.payee_id == user_id)
        .group_by(Settlement.currency)
        .all(),
        -1,
    )
    return {currency: amount for currency, amount in net.items() if amount != 0}


def record_settlement_payment(
    db: Session, trip_id: int, settlement_data: SettlementCreate, current_user: User
) -> tuple[Settlement, bool, Decimal]:
    """
    Members settle balances.
    Matches activity diagram:
      Members settle balances -> All balances cleared?
        [NO]  -> show pending balance -> Notify Affected Members
        [YES] -> Mark Settlement Complete (Trip finished)
    """
    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=True)
    ledger_currency = require_single_ledger_currency(db, trip_id)

    if settlement_data.payee_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot record a settlement payment to yourself.",
        )

    # Verify payee belongs to trip
    payee_membership = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id == settlement_data.payee_id,
        )
        .first()
    )
    if not payee_membership:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The payee is not a member of this trip.",
        )

    settlement = Settlement(
        trip_id=trip_id,
        payer_id=current_user.id,
        payee_id=settlement_data.payee_id,
        amount=settlement_data.amount,
        currency=ledger_currency,
        notes=settlement_data.notes,
    )
    db.add(settlement)
    db.flush()

    # Recalculate balances
    _, _, pending_balance, all_cleared = calculate_balances_and_simplify_debt(
        db, trip_id, ledger_currency=ledger_currency
    )

    trip_state = get_or_create_settlement_state(db, trip_id)

    if all_cleared:
        # [YES] -> Mark Settlement Complete (Trip finished)
        trip_state.status = TripSettlementStatus.settled
        trip_state.settled_at = datetime.now(timezone.utc)

        # Notify all trip members
        all_members = db.query(TripMember).filter(TripMember.trip_id == trip_id).all()
        for tm in all_members:
            db.add(
                Notification(
                    user_id=tm.user_id,
                    trip_id=trip_id,
                    notification_type="trip_settled",
                    message=f"All balances cleared for trip '{trip.title}'! Settlement is complete and trip is marked finished.",
                )
            )
    else:
        # [NO] -> show pending balance -> Notify Affected Members
        db.add(
            Notification(
                user_id=settlement_data.payee_id,
                trip_id=trip_id,
                notification_type="settlement_made",
                message=f"{current_user.name} paid you {settlement.currency} {settlement.amount:.2f}. Pending trip balance remaining: {settlement.currency} {pending_balance:.2f}.",
            )
        )

    db.commit()
    db.refresh(settlement)
    return settlement, all_cleared, pending_balance


def get_trip_ledger_dashboard(
    db: Session, trip_id: int, current_user: User
) -> TripLedgerDashboard:
    """
    Compile the full ledger dashboard for the active trip matching all diagram UI nodes.
    """
    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user)
    trip_state = get_or_create_settlement_state(db, trip_id)
    currencies = trip_ledger_currencies(db, trip_id)
    ledger_currency = currencies[0] if currencies else DEFAULT_LEDGER_CURRENCY
    mixed_currencies = len(currencies) > 1

    if mixed_currencies:
        member_balances, who_owes_whom, pending_debt, all_cleared = [], [], None, False
    else:
        member_balances, who_owes_whom, pending_debt, all_cleared = (
            calculate_balances_and_simplify_debt(db, trip_id, ledger_currency=ledger_currency)
        )

    # Fetch expenses and settlements serialized via Pydantic model_validate
    expenses = (
        db.query(Expense)
        .options(
            selectinload(Expense.payer),
            selectinload(Expense.splits).selectinload(ExpenseSplit.user),
            selectinload(Expense.disputes).selectinload(Dispute.raised_by),
        )
        .filter(Expense.trip_id == trip_id)
        .order_by(Expense.created_at.desc())
        .all()
    )
    total_trip_expenses = None if mixed_currencies else sum((exp.amount for exp in expenses), Decimal("0.00"))
    expense_responses = [ExpenseResponse.model_validate(exp) for exp in expenses]

    settlements = (
        db.query(Settlement)
        .options(
            selectinload(Settlement.payer),
            selectinload(Settlement.payee),
        )
        .filter(Settlement.trip_id == trip_id)
        .order_by(Settlement.created_at.desc())
        .all()
    )
    settlement_responses = [SettlementResponse.model_validate(st) for st in settlements]

    members_list = get_trip_members_list(db, trip_id)

    return TripLedgerDashboard(
        trip_id=trip.id,
        trip_title=trip.title,
        trip_status=trip_state.status.value,
        trip_lifecycle_status="ended" if trip_has_ended(trip) else "active",
        is_host=(trip.host_id == current_user.id),
        currency=ledger_currency,
        mixed_currencies=mixed_currencies,
        total_expenses=total_trip_expenses,
        all_balances_cleared=all_cleared,
        pending_balance_amount=pending_debt,
        expenses=expense_responses,
        who_owes_whom=who_owes_whom,
        member_balances=member_balances,
        settlements=settlement_responses,
        members=members_list,
    )


def send_host_payment_nudges(db: Session, trip_id: int, current_user: User) -> dict:
    """
    Host-only service to send payment reminder nudges to members with pending balances.
    Excludes settled members.
    Rejects non-hosts with HTTP 403 Forbidden.
    """
    trip, _ = get_trip_and_verify_membership(db, trip_id, current_user, for_update=True)
    require_trip_host(trip, current_user.id, detail="Only the trip host can send payment nudges to members.")
    require_trip_not_ended(trip, detail="This trip has ended. Payment reminders are closed.")
    ledger_currency = require_single_ledger_currency(db, trip_id)

    member_balances, _, total_pending_debt, all_cleared = (
        calculate_balances_and_simplify_debt(db, trip_id, ledger_currency=ledger_currency)
    )

    if all_cleared or total_pending_debt == 0:
        return {
            "message": "All balances are settled. No members have pending payments to nudge.",
            "nudged_count": 0,
            "nudged_users": [],
        }

    debtor_balances = [m for m in member_balances if m.net_balance < 0]
    if not debtor_balances:
        return {
            "message": "No members currently owe money. No nudges sent.",
            "nudged_count": 0,
            "nudged_users": [],
        }

    nudged_users = []
    for debtor in debtor_balances:
        debt_amount = abs(debtor.net_balance)
        notif = Notification(
            user_id=debtor.user_id,
            trip_id=trip.id,
            expense_id=None,
            notification_type="payment_nudge",
            message=(
                f"Reminder from trip host {current_user.name}: You have an outstanding balance "
                f"of {ledger_currency} {debt_amount:.2f} for trip '{trip.title}'. Please settle your pending balance."
            ),
        )
        db.add(notif)
        nudged_users.append(debtor.user_name)

    db.commit()

    return {
        "message": f"Successfully sent payment nudges to {len(nudged_users)} member(s).",
        "nudged_count": len(nudged_users),
        "nudged_users": nudged_users,
    }
