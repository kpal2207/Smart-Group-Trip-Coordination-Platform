"""Emergency SOS API Router for group trips."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.sos import SOSCreate, SOSResponse

router = APIRouter(prefix="/trips", tags=["Emergency SOS"])


def _require_trip_and_membership(db: Session, trip_id: int, user_id: int) -> tuple[Trip, TripMember]:
    """Verify that the trip exists and the user is an enrolled member."""
    trip = db.query(Trip).filter(Trip.id == trip_id).first()
    if trip is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found.",
        )

    membership = (
        db.query(TripMember)
        .filter(TripMember.trip_id == trip_id, TripMember.user_id == user_id)
        .first()
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You must be an active member of this trip.",
        )

    return trip, membership


def _build_sos_response(alert: SOSAlert, user: User | None = None) -> SOSResponse:
    """Build response model with author details."""
    u = user or alert.user
    return SOSResponse(
        id=alert.id,
        trip_id=alert.trip_id,
        user_id=alert.user_id,
        user_name=u.name if u else None,
        user_email=u.email if u else None,
        status=alert.status.value if hasattr(alert.status, "value") else str(alert.status),
        latitude=alert.latitude,
        longitude=alert.longitude,
        message=alert.message,
        created_at=alert.created_at,
        updated_at=alert.updated_at,
        resolved_at=alert.resolved_at,
    )


@router.post(
    "/{trip_id}/sos",
    response_model=SOSResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create an emergency SOS alert for a trip",
    responses={
        403: {"description": "Caller is not an active member of this trip."},
        404: {"description": "Trip not found."},
    },
)
def create_sos_alert(
    trip_id: int,
    payload: SOSCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> SOSResponse:
    """Trigger an emergency SOS alert. Requires trip membership."""
    _require_trip_and_membership(db, trip_id, current_user.id)

    now = datetime.now(timezone.utc)
    alert = SOSAlert(
        trip_id=trip_id,
        user_id=current_user.id,
        status=SOSStatus.active,
        latitude=payload.latitude,
        longitude=payload.longitude,
        message=payload.message.strip() if payload.message else None,
        created_at=now,
        updated_at=now,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)

    return _build_sos_response(alert, current_user)


@router.get(
    "/{trip_id}/sos/active",
    response_model=list[SOSResponse],
    summary="Get active SOS alerts for a trip",
    responses={
        403: {"description": "Caller is not an active member of this trip."},
        404: {"description": "Trip not found."},
    },
)
def get_active_sos_alerts(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[SOSResponse]:
    """List all currently active SOS alerts for a trip."""
    _require_trip_and_membership(db, trip_id, current_user.id)

    alerts = (
        db.query(SOSAlert)
        .filter(SOSAlert.trip_id == trip_id, SOSAlert.status == SOSStatus.active)
        .order_by(SOSAlert.created_at.desc())
        .all()
    )

    return [_build_sos_response(alert) for alert in alerts]


@router.post(
    "/{trip_id}/sos/{sos_id}/cancel",
    response_model=SOSResponse,
    summary="Cancel an active SOS alert",
    responses={
        403: {"description": "Caller is not authorized to cancel this SOS alert."},
        404: {"description": "Trip or SOS alert not found."},
    },
)
def cancel_sos_alert(
    trip_id: int,
    sos_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> SOSResponse:
    """Cancel an SOS alert. Only the alert creator or the trip host can cancel it."""
    trip, _ = _require_trip_and_membership(db, trip_id, current_user.id)

    alert = db.query(SOSAlert).filter(SOSAlert.id == sos_id).first()
    if alert is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SOS alert not found.",
        )

    # Cross-trip isolation verification
    if alert.trip_id != trip_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SOS alert not found in this trip.",
        )

    # Authorization: Only the creator or the trip host can cancel
    is_creator = alert.user_id == current_user.id
    is_host = trip.host_id == current_user.id
    if not (is_creator or is_host):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the alert creator or the trip host can cancel an SOS alert.",
        )

    now = datetime.now(timezone.utc)
    alert.status = SOSStatus.cancelled
    alert.resolved_at = now
    alert.updated_at = now

    db.commit()
    db.refresh(alert)

    return _build_sos_response(alert)
