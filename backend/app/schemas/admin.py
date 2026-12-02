"""Pydantic schemas for Admin Reporting aggregate APIs."""

from datetime import date
from pydantic import BaseModel


class CurrencyVolumeSummary(BaseModel):
    currency: str
    expense_count: int
    total_amount: float


class ExpenseStatusSummary(BaseModel):
    status: str
    expense_count: int
    total_amount: float | None
    by_currency: list[CurrencyVolumeSummary]


class GroupSizeStats(BaseModel):
    total_trips: int
    total_memberships: int
    average_group_size: float
    min_group_size: int
    max_group_size: int


class TripGroupSizeItem(BaseModel):
    trip_id: int
    title: str
    trip_status: str
    member_count: int
    going_count: int


class GroupSizeReportResponse(BaseModel):
    summary: GroupSizeStats
    trips: list[TripGroupSizeItem]


class SOSCountsSummary(BaseModel):
    total: int
    active: int
    resolved: int
    cancelled: int


class TripSOSCountItem(BaseModel):
    trip_id: int
    title: str
    trip_status: str
    total: int
    active: int
    resolved: int
    cancelled: int


class SOSReportResponse(BaseModel):
    summary: SOSCountsSummary
    trips: list[TripSOSCountItem]


class ExpenseVolumeSummary(BaseModel):
    total_expenses_count: int
    by_currency: list[CurrencyVolumeSummary]
    by_status: list[ExpenseStatusSummary]


class TripExpenseVolumeItem(BaseModel):
    trip_id: int
    title: str
    trip_status: str
    expense_count: int
    by_currency: list[CurrencyVolumeSummary]


class ExpenseVolumeReportResponse(BaseModel):
    summary: ExpenseVolumeSummary
    trips: list[TripExpenseVolumeItem]


class ActiveTripItem(BaseModel):
    trip_id: int
    title: str
    destination: str
    start_date: date
    end_date: date
    trip_status: str
    member_count: int


class ActiveTripsReportResponse(BaseModel):
    active_trips_count: int
    ended_trips_count: int
    total_trips_count: int
    trips: list[ActiveTripItem]


class AdminOverviewReportResponse(BaseModel):
    total_users_count: int
    active_trips_count: int
    ended_trips_count: int
    total_trips_count: int
    group_sizes: GroupSizeStats
    sos_counts: SOSCountsSummary
    expense_volume: ExpenseVolumeSummary


class TripReportItem(BaseModel):
    trip_id: int
    title: str
    destination: str
    trip_status: str
    start_date: date
    end_date: date
    member_count: int
    going_count: int
    sos_total_count: int
    sos_active_count: int
    expense_count: int
    expense_totals_by_currency: list[CurrencyVolumeSummary]
