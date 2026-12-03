"""Authenticated REST endpoints for convoy location telemetry."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip_member
from app.models.convoy_telemetry import ConvoyTelemetry
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.telemetry import (
    ConvoyLocationResponse,
    TelemetryPingCreate,
    TelemetryPingResponse,
)

from app.services.rate_limits import enforce_rate_limit
from app.services.realtime import convoy_topic, publish
from app.trip_lifecycle import trip_end_reason

router = APIRouter(prefix="/trips", tags=["Telemetry"])


@router.post(
    "/{trip_id}/telemetry",
    response_model=TelemetryPingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Submit the authenticated member's latest GPS ping",
    responses={403: {"description": "Caller is not an active trip member."}},
)
def submit_telemetry(
    trip_id: int,
    payload: TelemetryPingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> TelemetryPingResponse:
    """Persist one validated ping. Identity comes from the token, never body fields.

    Ghost Mode pings are retained, while coordinates are masked in every API
    response, including the submitting member's acknowledgement.
    """
    trip = (
        db.query(Trip)
        .filter(Trip.id == trip_id)
        .with_for_update(read=True)
        .first()
    )
    require_trip_member(db, trip_id, current_user.id, for_update=True)
    enforce_rate_limit("telemetry", current_user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")

    end_reason = trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date())
    if end_reason == "host":
        raise HTTPException(
            status_code=409,
            detail="This trip has ended. GPS updates are closed.",
        )
    if end_reason == "scheduled":
        raise HTTPException(
            status_code=400,
            detail="Trip has ended. Telemetry submissions are no longer accepted.",
        )
    received_at = datetime.now(timezone.utc)
    sent_at = payload.client_sent_at
    if sent_at is not None:
        if sent_at - received_at > timedelta(minutes=1):
            raise HTTPException(status_code=422, detail="GPS sharing requires your device clock to be in sync.")
        # The membership lock serializes this comparison and insert per sender.
        latest_ordered = (
            db.query(ConvoyTelemetry)
            .filter_by(trip_id=trip_id, user_id=current_user.id)
            .filter(ConvoyTelemetry.client_sent_at.is_not(None))
            .order_by(ConvoyTelemetry.recorded_at.desc(), ConvoyTelemetry.id.desc())
            .first()
        )
        if latest_ordered is not None and sent_at <= latest_ordered.client_sent_at:
            return _ping_response(latest_ordered)

    ping = ConvoyTelemetry(
        trip_id=trip_id,
        user_id=current_user.id,
        latitude=payload.latitude,
        longitude=payload.longitude,
        speed_kmh=payload.speed_kmh,
        heading=payload.heading,
        is_ghost_mode=payload.is_ghost_mode,
        client_sent_at=sent_at,
        recorded_at=received_at,
    )
    db.add(ping)
    db.flush()
    # Members receive this server-built ping, never a client-supplied one, so
    # identity and Ghost Mode masking cannot be forged.
    publish(db, convoy_topic(trip_id, trip.realtime_epoch or 1), "telemetry_ping", {
        "user_id": current_user.id,
        "name": current_user.name,
        "latitude": None if ping.is_ghost_mode else ping.latitude,
        "longitude": None if ping.is_ghost_mode else ping.longitude,
        "speed_kmh": ping.speed_kmh,
        "heading": ping.heading,
        "is_ghost_mode": ping.is_ghost_mode,
        "location_status": "hidden" if ping.is_ghost_mode else "fresh",
        "recorded_at": ping.recorded_at.isoformat(),
    })
    db.commit()
    db.refresh(ping)
    return _ping_response(ping)


def _ping_response(ping: ConvoyTelemetry) -> TelemetryPingResponse:
    return TelemetryPingResponse(
        id=ping.id,
        trip_id=ping.trip_id,
        user_id=ping.user_id,
        latitude=None if ping.is_ghost_mode else ping.latitude,
        longitude=None if ping.is_ghost_mode else ping.longitude,
        speed_kmh=ping.speed_kmh,
        heading=ping.heading,
        is_ghost_mode=ping.is_ghost_mode,
        recorded_at=ping.recorded_at,
    )


@router.get(
    "/{trip_id}/convoy/locations",
    response_model=list[ConvoyLocationResponse],
    summary="List each trip member's latest location and freshness state",
    responses={403: {"description": "Caller is not an active trip member."}},
)
def get_convoy_locations(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ConvoyLocationResponse]:
    """Return each enrolled member, even when no telemetry ping exists.

    Fresh is at most 60 seconds old; stale is 60 seconds to 5 minutes; older
    or missing pings are unavailable. Ghost Mode always masks both coordinates
    and returns the explicit hidden status.
    """
    require_trip_member(db, trip_id, current_user.id)

    latest_ids = (
        db.query(
            ConvoyTelemetry.id.label("ping_id"),
            ConvoyTelemetry.user_id.label("user_id"),
            func.row_number()
            .over(
                partition_by=ConvoyTelemetry.user_id,
                order_by=(ConvoyTelemetry.recorded_at.desc(), ConvoyTelemetry.id.desc()),
            )
            .label("position"),
        )
        .filter(ConvoyTelemetry.trip_id == trip_id)
        .subquery()
    )
    rows = (
        db.query(TripMember, User, ConvoyTelemetry)
        .join(User, User.id == TripMember.user_id)
        .outerjoin(
            latest_ids,
            and_(
                latest_ids.c.user_id == TripMember.user_id,
                latest_ids.c.position == 1,
            ),
        )
        .outerjoin(ConvoyTelemetry, ConvoyTelemetry.id == latest_ids.c.ping_id)
        .filter(TripMember.trip_id == trip_id)
        .order_by(User.name.asc(), User.id.asc())
        .all()
    )

    now = datetime.now(timezone.utc)
    locations: list[ConvoyLocationResponse] = []
    for _membership, member, ping in rows:
        if ping is None:
            locations.append(ConvoyLocationResponse(
                user_id=member.id,
                name=member.name,
                latitude=None,
                longitude=None,
                speed_kmh=None,
                heading=None,
                is_ghost_mode=False,
                location_status="unavailable",
                recorded_at=None,
            ))
            continue

        if ping.is_ghost_mode:
            location_status = "hidden"
        else:
            recorded_at = ping.recorded_at
            comparison_now = now if recorded_at.tzinfo else now.replace(tzinfo=None)
            age_seconds = (comparison_now - recorded_at).total_seconds()
            if age_seconds <= 60:
                location_status = "fresh"
            elif age_seconds <= 300:
                location_status = "stale"
            else:
                location_status = "unavailable"

        coordinates_visible = location_status in {"fresh", "stale"}
        locations.append(ConvoyLocationResponse(
            user_id=member.id,
            name=member.name,
            latitude=ping.latitude if coordinates_visible else None,
            longitude=ping.longitude if coordinates_visible else None,
            speed_kmh=ping.speed_kmh,
            heading=ping.heading,
            is_ghost_mode=ping.is_ghost_mode,
            location_status=location_status,
            recorded_at=ping.recorded_at,
        ))
    return locations
