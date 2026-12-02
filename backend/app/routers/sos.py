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
from app.services.rate_limits import enforce_rate_limit
from app.services.realtime import publish, sos_topic

router = APIRouter(prefix="/trips", tags=["Emergency SOS"])


def _publish_sos_event(db: Session, alert: SOSAlert, event: str) -> None:
    """Signal members to refetch SOS alerts; the payload never carries location or notes."""
    publish(db, sos_topic(alert.trip_id), event, {"alert_id": alert.id, "event": event})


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
    *,
    lock_alert: bool = False,
) -> tuple[Trip, SOSAlert]:
    """Load trip (verifying membership) and SOS alert with cross-trip isolation."""
    trip, _ = require_trip_and_member(db, trip_id, user_id)

    query = (
        db.query(SOSAlert)
        .options(selectinload(SOSAlert.user))
        .filter(SOSAlert.id == sos_id)
    )
    if lock_alert:
        query = query.with_for_update()

    alert = query.first()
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


def _apply_active_sos_transition(
    db: Session,
    alert: SOSAlert,
    *,
    target_status: SOSStatus,
    conflict_detail: str,
    update_resolved_at: bool,
) -> None:
    """Atomically transition an active SOS alert or raise 409 Conflict if it lost a race."""
    if alert.status != SOSStatus.active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=conflict_detail,
        )

    now = datetime.now(timezone.utc)
    update_values = {
        SOSAlert.status: target_status,
        SOSAlert.updated_at: now,
    }
    if update_resolved_at:
        update_values[SOSAlert.resolved_at] = now

    updated_rows = (
        db.query(SOSAlert)
        .filter(
            SOSAlert.id == alert.id,
            SOSAlert.trip_id == alert.trip_id,
            SOSAlert.status == SOSStatus.active,
        )
        .update(update_values, synchronize_session=False)
    )
    if updated_rows == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=conflict_detail,
        )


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
    enforce_rate_limit("sos", current_user.id)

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

    db.flush()
    _publish_sos_event(db, alert, "sos_triggered")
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


def _host_transition_sos_alert(
    db: Session,
    trip_id: int,
    sos_id: int,
    current_user: User,
    *,
    host_detail: str,
    target_status: SOSStatus,
    conflict_detail: str,
    update_resolved_at: bool,
    notification_type: str,
    notification_message: str,
) -> SOSResponse:
    """Execute a host-only atomic SOS state transition and notify the alert creator."""
    trip, alert = _get_trip_and_sos_alert(db, trip_id, sos_id, current_user.id, lock_alert=True)
    require_trip_host(trip, current_user.id, detail=host_detail)

    _apply_active_sos_transition(
        db,
        alert,
        target_status=target_status,
        conflict_detail=conflict_detail,
        update_resolved_at=update_resolved_at,
    )
    _notify_sos_creator(
        db,
        alert,
        trip_id,
        current_user.id,
        notification_type,
        notification_message,
    )

    _publish_sos_event(db, alert, notification_type)
    db.commit()
    db.expire(alert)
    db.refresh(alert)
    return _build_sos_response(alert)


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
    return _host_transition_sos_alert(
        db,
        trip_id,
        sos_id,
        current_user,
        host_detail="Only the trip host can acknowledge an SOS alert.",
        target_status=SOSStatus.active,
        conflict_detail="Only active SOS alerts can be acknowledged.",
        update_resolved_at=False,
        notification_type="sos_acknowledged",
        notification_message=f"{current_user.name} (Host) acknowledged your SOS alert.",
    )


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
    return _host_transition_sos_alert(
        db,
        trip_id,
        sos_id,
        current_user,
        host_detail="Only the trip host can resolve an SOS alert.",
        target_status=SOSStatus.resolved,
        conflict_detail="Only active SOS alerts can be resolved.",
        update_resolved_at=True,
        notification_type="sos_resolved",
        notification_message=f"{current_user.name} (Host) resolved your SOS alert.",
    )


@router.post(
    "/{trip_id}/sos/{sos_id}/cancel",
    response_model=SOSResponse,
    summary="Cancel an active SOS alert",
    responses={
        403: {"description": "Caller is not authorized to cancel this SOS alert."},
        404: {"description": "Trip or SOS alert not found."},
        409: {"description": "Only active SOS alerts can be cancelled."},
    },
)
def cancel_sos_alert(
    trip_id: int,
    sos_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> SOSResponse:
    """Cancel an active SOS alert. Only the alert creator or the trip host can cancel it."""
    trip, alert = _get_trip_and_sos_alert(db, trip_id, sos_id, current_user.id, lock_alert=True)

    # Authorization: Only the creator or the trip host can cancel
    is_creator = alert.user_id == current_user.id
    is_host = trip.host_id == current_user.id
    if not (is_creator or is_host):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the creator or the trip host can cancel an SOS alert.",
        )

    _apply_active_sos_transition(
        db,
        alert,
        target_status=SOSStatus.cancelled,
        conflict_detail="Only active SOS alerts can be cancelled.",
        update_resolved_at=True,
    )

    _publish_sos_event(db, alert, "sos_cancelled")
    db.commit()
    db.expire(alert)
    db.refresh(alert)

    return _build_sos_response(alert)
