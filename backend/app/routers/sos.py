"""Emergency SOS API Router for group trips."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip_and_member, require_trip_host
from app.models.expense import Notification
from app.models.sos import SOSAlert, SOSStatus
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.sos import SOSCreate, SOSResponse

router = APIRouter(prefix="/trips", tags=["Emergency SOS"])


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


def _get_trip_and_sos_alert(
    db: Session,
    trip_id: int,
    sos_id: int,
    user_id: int,
) -> tuple[Trip, SOSAlert]:
    """Load trip (verifying membership) and SOS alert with cross-trip isolation."""
    trip, _ = require_trip_and_member(db, trip_id, user_id)

    alert = (
        db.query(SOSAlert)
        .options(selectinload(SOSAlert.user))
        .filter(SOSAlert.id == sos_id)
        .first()
    )
    if alert is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SOS alert not found.",
        )

    if alert.trip_id != trip_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SOS alert not found in this trip.",
        )

    return trip, alert


def _notify_sos_creator(
    db: Session,
    alert: SOSAlert,
    trip_id: int,
    actor_id: int,
    notification_type: str,
    message: str,
) -> None:
    """Send a notification to the SOS creator when another trip member acts on it."""
    if alert.user_id != actor_id:
        db.add(
            Notification(
                user_id=alert.user_id,
                trip_id=trip_id,
                notification_type=notification_type,
                message=message,
            )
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
    """Trigger an emergency SOS alert and notify all other trip members."""
    require_trip_and_member(db, trip_id, current_user.id)

    now = datetime.now(timezone.utc)
    cleaned_message = payload.message.strip() if payload.message else None
    alert = SOSAlert(
        trip_id=trip_id,
        user_id=current_user.id,
        status=SOSStatus.active,
        latitude=payload.latitude,
        longitude=payload.longitude,
        message=cleaned_message or None,
        created_at=now,
        updated_at=now,
    )
    db.add(alert)

    other_members = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id != current_user.id,
        )
        .all()
    )
    summary_msg = alert.message or "Emergency assistance requested immediately."
    for member in other_members:
        db.add(
            Notification(
                user_id=member.user_id,
                trip_id=trip_id,
                notification_type="sos_triggered",
                message=f"EMERGENCY SOS from {current_user.name}: {summary_msg}",
            )
        )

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
    require_trip_and_member(db, trip_id, current_user.id)

    alerts = (
        db.query(SOSAlert)
        .options(selectinload(SOSAlert.user))
        .filter(SOSAlert.trip_id == trip_id, SOSAlert.status == SOSStatus.active)
        .order_by(SOSAlert.created_at.desc())
        .all()
    )

    return [_build_sos_response(alert) for alert in alerts]


@router.post(
    "/{trip_id}/sos/{sos_id}/acknowledge",
    response_model=SOSResponse,
    summary="Host acknowledges an active SOS alert",
    responses={
        403: {"description": "Only the trip host can acknowledge an SOS alert."},
        404: {"description": "Trip or SOS alert not found."},
        409: {"description": "Only active SOS alerts can be acknowledged."},
    },
)
def acknowledge_sos_alert(
    trip_id: int,
    sos_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> SOSResponse:
    """Allow the trip host to acknowledge an active SOS alert and notify the sender."""
    trip, alert = _get_trip_and_sos_alert(db, trip_id, sos_id, current_user.id)
    require_trip_host(trip, current_user.id, detail="Only the trip host can acknowledge an SOS alert.")

    if alert.status != SOSStatus.active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only active SOS alerts can be acknowledged.",
        )

    alert.updated_at = datetime.now(timezone.utc)
    _notify_sos_creator(
        db,
        alert,
        trip_id,
        current_user.id,
        "sos_acknowledged",
        f"{current_user.name} (Host) acknowledged your SOS alert.",
    )

    db.commit()
    db.refresh(alert)
    return _build_sos_response(alert)


@router.post(
    "/{trip_id}/sos/{sos_id}/resolve",
    response_model=SOSResponse,
    summary="Host resolves an active SOS alert",
    responses={
        403: {"description": "Only the trip host can resolve an SOS alert."},
        404: {"description": "Trip or SOS alert not found."},
        409: {"description": "Only active SOS alerts can be resolved."},
    },
)
def resolve_sos_alert(
    trip_id: int,
    sos_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> SOSResponse:
    """Allow the trip host to mark an active SOS alert as resolved."""
    trip, alert = _get_trip_and_sos_alert(db, trip_id, sos_id, current_user.id)
    require_trip_host(trip, current_user.id, detail="Only the trip host can resolve an SOS alert.")

    if alert.status != SOSStatus.active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only active SOS alerts can be resolved.",
        )

    now = datetime.now(timezone.utc)
    alert.status = SOSStatus.resolved
    alert.resolved_at = now
    alert.updated_at = now
    _notify_sos_creator(
        db,
        alert,
        trip_id,
        current_user.id,
        "sos_resolved",
        f"{current_user.name} (Host) resolved your SOS alert.",
    )

    db.commit()
    db.refresh(alert)
    return _build_sos_response(alert)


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
    trip, alert = _get_trip_and_sos_alert(db, trip_id, sos_id, current_user.id)

    # Authorization: Only the creator or the trip host can cancel
    is_creator = alert.user_id == current_user.id
    is_host = trip.host_id == current_user.id
    if not (is_creator or is_host):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the creator or the trip host can cancel an SOS alert.",
        )

    now = datetime.now(timezone.utc)
    alert.status = SOSStatus.cancelled
    alert.resolved_at = now
    alert.updated_at = now

    db.commit()
    db.refresh(alert)

    return _build_sos_response(alert)
