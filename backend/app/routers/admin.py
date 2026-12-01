"""Admin-only aggregate reporting API endpoints."""

from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_admin
from app.schemas.admin import (
    ActiveTripsReportResponse,
    AdminOverviewReportResponse,
    ExpenseVolumeReportResponse,
    GroupSizeReportResponse,
    SOSReportResponse,
    TripReportItem,
)
from app.services import admin as admin_service

router = APIRouter(
    prefix="/admin",
    tags=["Admin Reporting"],
    dependencies=[Depends(require_admin)],
)


@router.get("/reports/overview", response_model=AdminOverviewReportResponse)
def get_admin_overview_report(db: Session = Depends(get_db)):
    """Return overall platform aggregate metrics (trips, group sizes, SOS counts, expense volume)."""
    return admin_service.get_overview_report(db)


@router.get("/reports/active-trips", response_model=ActiveTripsReportResponse)
def get_active_trips_report(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Return active trip counts and per-trip summaries without member coordinates."""
    return admin_service.get_active_trips_report(db, limit=limit, offset=offset)


@router.get("/reports/group-sizes", response_model=GroupSizeReportResponse)
def get_group_sizes_report(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Return aggregate group size statistics and per-trip member counts."""
    return admin_service.get_group_sizes_report(db, limit=limit, offset=offset)


@router.get("/reports/sos", response_model=SOSReportResponse)
def get_sos_report(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Return aggregate SOS alert counts by status without exposing coordinates."""
    return admin_service.get_sos_report(db, limit=limit, offset=offset)


@router.get("/reports/expenses", response_model=ExpenseVolumeReportResponse)
def get_expenses_report(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Return aggregate expense volume by currency, status, and trip."""
    return admin_service.get_expenses_report(db, limit=limit, offset=offset)


@router.get("/reports/trips", response_model=list[TripReportItem])
def get_trips_report(
    status: Literal["active", "ended"] | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Return aggregated per-trip metrics (members, SOS counts, expense volume)."""
    return admin_service.get_trip_reports(db, status_filter=status, limit=limit, offset=offset)
