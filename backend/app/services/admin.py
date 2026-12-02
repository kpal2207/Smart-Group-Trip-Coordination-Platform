"""Service layer for Admin Reporting aggregate queries.

All queries return aggregate statistics only and intentionally exclude
member/SOS/telemetry latitude and longitude coordinates.
"""

from collections import defaultdict
from datetime import date, datetime, timezone

from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session

from app.models.expense import Expense
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import RSVPStatus, Trip, TripMember, TripStatus
from app.models.user import User
from app.schemas.admin import (
    ActiveTripItem,
    ActiveTripsReportResponse,
    AdminOverviewReportResponse,
    CurrencyVolumeSummary,
    ExpenseStatusSummary,
    ExpenseVolumeReportResponse,
    ExpenseVolumeSummary,
    GroupSizeReportResponse,
    GroupSizeStats,
    SOSCountsSummary,
    SOSReportResponse,
    TripExpenseVolumeItem,
    TripGroupSizeItem,
    TripReportItem,
    TripSOSCountItem,
)
from app.trip_lifecycle import trip_end_reason


def _round_amount(value) -> float:
    return round(float(value or 0.0), 2)


def _today_utc() -> date:
    return datetime.now(timezone.utc).date()


def _effective_active_condition(today: date):
    return and_(
        Trip.trip_status == TripStatus.active.value,
        or_(Trip.end_date.is_(None), Trip.end_date >= today),
    )


def _effective_ended_condition(today: date):
    return or_(
        Trip.trip_status == TripStatus.ended.value,
        Trip.end_date < today,
    )


def _effective_trip_status(trip_status: str, end_date: date | None, today: date) -> str:
    return (
        TripStatus.ended.value
        if trip_end_reason(trip_status, end_date, today=today) is not None
        else TripStatus.active.value
    )


def _get_trip_status_counts(db: Session, today: date) -> tuple[int, int, int]:
    active_cond = _effective_active_condition(today)
    row = db.query(
        func.count(Trip.id).label("total"),
        func.coalesce(
            func.sum(case((active_cond, 1), else_=0)),
            0,
        ).label("active"),
        func.coalesce(
            func.sum(case((_effective_ended_condition(today), 1), else_=0)),
            0,
        ).label("ended"),
    ).one()
    return int(row.active), int(row.ended), int(row.total)


def _get_group_size_summary(db: Session) -> GroupSizeStats:
    per_trip_counts = (
        db.query(
            Trip.id.label("trip_id"),
            func.count(TripMember.id).label("member_count"),
        )
        .outerjoin(TripMember, TripMember.trip_id == Trip.id)
        .group_by(Trip.id)
        .subquery()
    )

    stats = db.query(
        func.count(per_trip_counts.c.trip_id).label("total_trips"),
        func.coalesce(func.sum(per_trip_counts.c.member_count), 0).label("total_memberships"),
        func.coalesce(func.avg(per_trip_counts.c.member_count), 0.0).label("avg_size"),
        func.coalesce(func.min(per_trip_counts.c.member_count), 0).label("min_size"),
        func.coalesce(func.max(per_trip_counts.c.member_count), 0).label("max_size"),
    ).one()

    return GroupSizeStats(
        total_trips=int(stats.total_trips),
        total_memberships=int(stats.total_memberships),
        average_group_size=round(float(stats.avg_size or 0.0), 2),
        min_group_size=int(stats.min_size),
        max_group_size=int(stats.max_size),
    )


def _get_sos_summary(db: Session) -> SOSCountsSummary:
    row = db.query(
        func.count(SOSAlert.id).label("total"),
        func.coalesce(
            func.sum(case((SOSAlert.status == SOSStatus.active, 1), else_=0)),
            0,
        ).label("active"),
        func.coalesce(
            func.sum(case((SOSAlert.status == SOSStatus.resolved, 1), else_=0)),
            0,
        ).label("resolved"),
        func.coalesce(
            func.sum(case((SOSAlert.status == SOSStatus.cancelled, 1), else_=0)),
            0,
        ).label("cancelled"),
    ).one()

    return SOSCountsSummary(
        total=int(row.total),
        active=int(row.active),
        resolved=int(row.resolved),
        cancelled=int(row.cancelled),
    )


def _get_expense_summary(db: Session) -> ExpenseVolumeSummary:
    total_count = int(db.query(func.count(Expense.id)).scalar() or 0)

    currency_rows = (
        db.query(
            Expense.currency,
            func.count(Expense.id).label("expense_count"),
            func.coalesce(func.sum(Expense.amount), 0).label("total_amount"),
        )
        .group_by(Expense.currency)
        .order_by(Expense.currency.asc())
        .all()
    )

    status_rows = (
        db.query(
            Expense.status,
            Expense.currency,
            func.count(Expense.id).label("expense_count"),
            func.coalesce(func.sum(Expense.amount), 0).label("total_amount"),
        )
        .group_by(Expense.status, Expense.currency)
        .order_by(Expense.status.asc(), Expense.currency.asc())
        .all()
    )

    volumes_by_status: dict[str, list[CurrencyVolumeSummary]] = defaultdict(list)
    for row in status_rows:
        volumes_by_status[row.status.value].append(
            CurrencyVolumeSummary(
                currency=row.currency,
                expense_count=int(row.expense_count),
                total_amount=_round_amount(row.total_amount),
            )
        )

    return ExpenseVolumeSummary(
        total_expenses_count=total_count,
        by_currency=[
            CurrencyVolumeSummary(
                currency=row.currency,
                expense_count=int(row.expense_count),
                total_amount=_round_amount(row.total_amount),
            )
            for row in currency_rows
        ],
        by_status=[
            ExpenseStatusSummary(
                status=expense_status,
                expense_count=sum(volume.expense_count for volume in volumes),
                total_amount=volumes[0].total_amount if len(volumes) == 1 else None,
                by_currency=volumes,
            )
            for expense_status, volumes in volumes_by_status.items()
        ],
    )


def get_overview_report(db: Session) -> AdminOverviewReportResponse:
    today = _today_utc()
    total_users = int(db.query(func.count(User.id)).scalar() or 0)
    active_trips, ended_trips, total_trips = _get_trip_status_counts(db, today=today)

    return AdminOverviewReportResponse(
        total_users_count=total_users,
        active_trips_count=active_trips,
        ended_trips_count=ended_trips,
        total_trips_count=total_trips,
        group_sizes=_get_group_size_summary(db),
        sos_counts=_get_sos_summary(db),
        expense_volume=_get_expense_summary(db),
    )


def get_active_trips_report(db: Session, limit: int = 100, offset: int = 0) -> ActiveTripsReportResponse:
    today = _today_utc()
    active_trips, ended_trips, total_trips = _get_trip_status_counts(db, today=today)

    rows = (
        db.query(
            Trip.id,
            Trip.title,
            Trip.destination,
            Trip.start_date,
            Trip.end_date,
            Trip.trip_status,
            func.count(TripMember.id).label("member_count"),
        )
        .outerjoin(TripMember, TripMember.trip_id == Trip.id)
        .filter(_effective_active_condition(today))
        .group_by(Trip.id)
        .order_by(Trip.id.asc())
        .limit(limit)
        .offset(offset)
        .all()
    )

    return ActiveTripsReportResponse(
        active_trips_count=active_trips,
        ended_trips_count=ended_trips,
        total_trips_count=total_trips,
        trips=[
            ActiveTripItem(
                trip_id=row.id,
                title=row.title,
                destination=row.destination,
                start_date=row.start_date,
                end_date=row.end_date,
                trip_status=_effective_trip_status(row.trip_status, row.end_date, today),
                member_count=int(row.member_count),
            )
            for row in rows
        ],
    )


def get_group_sizes_report(db: Session, limit: int = 100, offset: int = 0) -> GroupSizeReportResponse:
    today = _today_utc()
    summary = _get_group_size_summary(db)

    rows = (
        db.query(
            Trip.id,
            Trip.title,
            Trip.trip_status,
            Trip.end_date,
            func.count(TripMember.id).label("member_count"),
            func.coalesce(
                func.sum(case((TripMember.rsvp_status == RSVPStatus.going, 1), else_=0)),
                0,
            ).label("going_count"),
        )
        .outerjoin(TripMember, TripMember.trip_id == Trip.id)
        .group_by(Trip.id)
        .order_by(Trip.id.asc())
        .limit(limit)
        .offset(offset)
        .all()
    )

    return GroupSizeReportResponse(
        summary=summary,
        trips=[
            TripGroupSizeItem(
                trip_id=row.id,
                title=row.title,
                trip_status=_effective_trip_status(row.trip_status, row.end_date, today),
                member_count=int(row.member_count),
                going_count=int(row.going_count),
            )
            for row in rows
        ],
    )


def get_sos_report(db: Session, limit: int = 100, offset: int = 0) -> SOSReportResponse:
    today = _today_utc()
    summary = _get_sos_summary(db)

    rows = (
        db.query(
            Trip.id,
            Trip.title,
            Trip.trip_status,
            Trip.end_date,
            func.count(SOSAlert.id).label("total"),
            func.coalesce(
                func.sum(case((SOSAlert.status == SOSStatus.active, 1), else_=0)),
                0,
            ).label("active"),
            func.coalesce(
                func.sum(case((SOSAlert.status == SOSStatus.resolved, 1), else_=0)),
                0,
            ).label("resolved"),
            func.coalesce(
                func.sum(case((SOSAlert.status == SOSStatus.cancelled, 1), else_=0)),
                0,
            ).label("cancelled"),
        )
        .outerjoin(SOSAlert, SOSAlert.trip_id == Trip.id)
        .group_by(Trip.id)
        .order_by(Trip.id.asc())
        .limit(limit)
        .offset(offset)
        .all()
    )

    return SOSReportResponse(
        summary=summary,
        trips=[
            TripSOSCountItem(
                trip_id=row.id,
                title=row.title,
                trip_status=_effective_trip_status(row.trip_status, row.end_date, today),
                total=int(row.total),
                active=int(row.active),
                resolved=int(row.resolved),
                cancelled=int(row.cancelled),
            )
            for row in rows
        ],
    )


def get_expenses_report(db: Session, limit: int = 100, offset: int = 0) -> ExpenseVolumeReportResponse:
    today = _today_utc()
    summary = _get_expense_summary(db)

    trip_rows = (
        db.query(
            Trip.id,
            Trip.title,
            Trip.trip_status,
            Trip.end_date,
        )
        .order_by(Trip.id.asc())
        .limit(limit)
        .offset(offset)
        .all()
    )
    trip_ids = [row.id for row in trip_rows]

    currency_by_trip: dict[int, list[CurrencyVolumeSummary]] = defaultdict(list)
    count_by_trip: dict[int, int] = defaultdict(int)

    if trip_ids:
        agg_rows = (
            db.query(
                Expense.trip_id,
                Expense.currency,
                func.count(Expense.id).label("expense_count"),
                func.coalesce(func.sum(Expense.amount), 0).label("total_amount"),
            )
            .filter(Expense.trip_id.in_(trip_ids))
            .group_by(Expense.trip_id, Expense.currency)
            .order_by(Expense.trip_id.asc(), Expense.currency.asc())
            .all()
        )
        for agg in agg_rows:
            cnt = int(agg.expense_count)
            count_by_trip[agg.trip_id] += cnt
            currency_by_trip[agg.trip_id].append(
                CurrencyVolumeSummary(
                    currency=agg.currency,
                    expense_count=cnt,
                    total_amount=_round_amount(agg.total_amount),
                )
            )

    return ExpenseVolumeReportResponse(
        summary=summary,
        trips=[
            TripExpenseVolumeItem(
                trip_id=row.id,
                title=row.title,
                trip_status=_effective_trip_status(row.trip_status, row.end_date, today),
                expense_count=count_by_trip[row.id],
                by_currency=currency_by_trip[row.id],
            )
            for row in trip_rows
        ],
    )


def get_trip_reports(
    db: Session,
    status_filter: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[TripReportItem]:
    """Return aggregated per-trip metrics using bounded SQL queries."""
    today = _today_utc()
    member_subq = (
        db.query(
            TripMember.trip_id.label("trip_id"),
            func.count(TripMember.id).label("member_count"),
            func.coalesce(
                func.sum(case((TripMember.rsvp_status == RSVPStatus.going, 1), else_=0)),
                0,
            ).label("going_count"),
        )
        .group_by(TripMember.trip_id)
        .subquery()
    )

    sos_subq = (
        db.query(
            SOSAlert.trip_id.label("trip_id"),
            func.count(SOSAlert.id).label("sos_total_count"),
            func.coalesce(
                func.sum(case((SOSAlert.status == SOSStatus.active, 1), else_=0)),
                0,
            ).label("sos_active_count"),
        )
        .group_by(SOSAlert.trip_id)
        .subquery()
    )

    query = (
        db.query(
            Trip.id,
            Trip.title,
            Trip.destination,
            Trip.trip_status,
            Trip.start_date,
            Trip.end_date,
            func.coalesce(member_subq.c.member_count, 0).label("member_count"),
            func.coalesce(member_subq.c.going_count, 0).label("going_count"),
            func.coalesce(sos_subq.c.sos_total_count, 0).label("sos_total_count"),
            func.coalesce(sos_subq.c.sos_active_count, 0).label("sos_active_count"),
        )
        .outerjoin(member_subq, member_subq.c.trip_id == Trip.id)
        .outerjoin(sos_subq, sos_subq.c.trip_id == Trip.id)
    )

    if status_filter == TripStatus.active.value:
        query = query.filter(_effective_active_condition(today))
    elif status_filter == TripStatus.ended.value:
        query = query.filter(_effective_ended_condition(today))

    trip_rows = query.order_by(Trip.id.asc()).limit(limit).offset(offset).all()
    trip_ids = [row.id for row in trip_rows]

    currency_by_trip: dict[int, list[CurrencyVolumeSummary]] = defaultdict(list)
    expense_count_by_trip: dict[int, int] = defaultdict(int)

    if trip_ids:
        expense_rows = (
            db.query(
                Expense.trip_id,
                Expense.currency,
                func.count(Expense.id).label("expense_count"),
                func.coalesce(func.sum(Expense.amount), 0).label("total_amount"),
            )
            .filter(Expense.trip_id.in_(trip_ids))
            .group_by(Expense.trip_id, Expense.currency)
            .order_by(Expense.trip_id.asc(), Expense.currency.asc())
            .all()
        )
        for exp in expense_rows:
            cnt = int(exp.expense_count)
            expense_count_by_trip[exp.trip_id] += cnt
            currency_by_trip[exp.trip_id].append(
                CurrencyVolumeSummary(
                    currency=exp.currency,
                    expense_count=cnt,
                    total_amount=_round_amount(exp.total_amount),
                )
            )

    return [
        TripReportItem(
            trip_id=row.id,
            title=row.title,
            destination=row.destination,
            trip_status=_effective_trip_status(row.trip_status, row.end_date, today),
            start_date=row.start_date,
            end_date=row.end_date,
            member_count=int(row.member_count),
            going_count=int(row.going_count),
            sos_total_count=int(row.sos_total_count),
            sos_active_count=int(row.sos_active_count),
            expense_count=expense_count_by_trip[row.id],
            expense_totals_by_currency=currency_by_trip[row.id],
        )
        for row in trip_rows
    ]
