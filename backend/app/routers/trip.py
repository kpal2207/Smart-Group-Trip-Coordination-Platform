"""
Trip API router.

All endpoints require a valid JWT (get_current_user dependency). The trip
code produced on creation can be shared as a link or entered manually; both
flows resolve to the same join endpoint.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import (
    TRIP_MEMBERSHIP_NOT_FOUND,
    require_trip,
    require_trip_host,
    require_trip_member,
    require_visible_trip_membership,
)
from app.models.itinerary import TripNextStop
from app.models.trip import MemberRole, Trip, TripMember
from app.models.user import User
from app.schemas.routing import RoutePoint, RouteRequest, RouteResponse
from app.schemas.smart_stops import SmartStopsRequest, SmartStopsResponse
from app.schemas.trip import (

    HostTransferRequest,
    JoinResponse,
    MemberRemovalResponse,
    MemberResponse,
    RSVPUpdate,
    TripCreate,
    TripDeadlineUpdate,
    TripJoin,
    TripMemberDetailResponse,
    MeetingPointUpdate,
    TripResponse,
    TripRSVPSummaryResponse,
)
from app.services.routing import get_driving_route
from app.services.expense import member_unsettled_balances
from app.services.meeting_point import set_meeting_point
from app.services.rate_limits import enforce_rate_limit
from app.services.realtime import publish_trip_changed
from app.services.smart_stops import find_smart_stops
from app.services.trip import (
    create_trip,
    get_trip_rsvp_summary,
    join_trip_by_code,
    submit_rsvp,
    update_rsvp_deadline,
)
from app.trip_lifecycle import trip_end_reason

router = APIRouter(prefix="/trips", tags=["Trips"])


def _build_join_response(trip: Trip, membership: TripMember) -> JoinResponse:
    """Shared helper to build the JoinResponse from a trip and membership."""
    return JoinResponse(
        message="Successfully joined the trip.",
        trip=TripResponse.model_validate(trip),
        membership=MemberResponse.model_validate(membership),
    )


def _get_trip_for_member(db: Session, trip_id: int, user_id: int) -> Trip:
    """Return a trip only when the requester is an enrolled member."""
    trip = require_trip(db, trip_id)
    require_trip_member(
        db,
        trip_id,
        user_id,
        missing_status=status.HTTP_404_NOT_FOUND,
        missing_detail=TRIP_MEMBERSHIP_NOT_FOUND,
    )
    return trip


def _require_host(trip: Trip, user_id: int) -> None:
    """Enforce the host role from the authoritative trips.host_id field."""
    require_trip_host(
        trip, user_id, detail="Only the trip host can manage members or transfer host ownership."
    )


# ---------------------------------------------------------------------------
# POST /trips — create a new trip
# ---------------------------------------------------------------------------

@router.post("/", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
def create_new_trip(
    trip_data: TripCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a trip; the authenticated user automatically becomes its host."""
    return create_trip(db, trip_data, current_user)


# ---------------------------------------------------------------------------
# POST /trips/join — join via JSON body
# ---------------------------------------------------------------------------

@router.post("/join", response_model=JoinResponse, status_code=status.HTTP_200_OK)
def join_trip(
    payload: TripJoin,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Join a trip using its unique code."""
    trip, membership = join_trip_by_code(db, payload.trip_code, current_user)
    return _build_join_response(trip, membership)


# ---------------------------------------------------------------------------
# GET /trips/join/{trip_code} — join via shareable link
# ---------------------------------------------------------------------------

@router.get("/join/{trip_code}", response_model=JoinResponse, status_code=status.HTTP_200_OK)
def join_trip_via_link(
    trip_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Join a trip by following a shareable link that contains the code."""
    trip, membership = join_trip_by_code(db, trip_code, current_user)
    return _build_join_response(trip, membership)


# ---------------------------------------------------------------------------
# GET /trips/ — list trips for the current user
# ---------------------------------------------------------------------------

@router.get("/", response_model=list[TripResponse])
def list_my_trips(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return all trips the authenticated user belongs to (as host or member)."""
    return (
        db.query(Trip)
        .join(TripMember, TripMember.trip_id == Trip.id)
        .filter(TripMember.user_id == current_user.id)
        .all()
    )


# ---------------------------------------------------------------------------
# GET /trips/{trip_id} — get a single trip by ID
# ---------------------------------------------------------------------------

@router.get("/{trip_id}", response_model=TripResponse)
def get_trip(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return details for a single trip the user is a member of."""
    trip, _ = require_visible_trip_membership(db, trip_id, current_user.id)
    return trip

# ---------------------------------------------------------------------------
# POST /trips/{trip_id}/route — driving geometry with a straight-line fallback
# ---------------------------------------------------------------------------

@router.post("/{trip_id}/route", response_model=RouteResponse, dependencies=[Depends(get_trip)])
async def get_trip_route(payload: RouteRequest) -> RouteResponse:
    """Compute a route between two coordinates supplied by a trip member."""
    return await get_driving_route(payload)


@router.post("/{trip_id}/smart-stops", response_model=SmartStopsResponse, dependencies=[Depends(get_trip)])
async def get_trip_smart_stops(
    payload: SmartStopsRequest, current_user: User = Depends(get_current_user),
) -> SmartStopsResponse:
    """Find nearby stops for an authenticated trip member."""
    await run_in_threadpool(enforce_rate_limit, "smart_stops", current_user.id)
    return await find_smart_stops(payload, category=payload.category)


# ---------------------------------------------------------------------------
# PATCH /trips/{trip_id}/meeting-point — host-only meeting point update
# ---------------------------------------------------------------------------

@router.patch("/{trip_id}/meeting-point", response_model=TripResponse)
def update_meeting_point(
    trip_id: int,
    payload: MeetingPointUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update the meeting point and notify every other trip member."""
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_host(trip, current_user.id, detail="Only the trip host can update the meeting point.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. Meeting point updates are closed.")

    linked_stop = db.get(TripNextStop, trip_id)
    if linked_stop is not None:
        db.delete(linked_stop)
    set_meeting_point(
        db, trip, name=payload.meeting_point_name,
        latitude=payload.meeting_point_lat, longitude=payload.meeting_point_lng,
    )
    publish_trip_changed(db, trip_id, "updated")

    db.commit()
    db.refresh(trip)
    return trip


# ---------------------------------------------------------------------------
# POST /trips/{trip_id}/end — host-only trip ending
# ---------------------------------------------------------------------------

@router.post("/{trip_id}/end", response_model=TripResponse)
def end_trip(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """End a trip early; only its host may change its lifecycle status."""
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_host(trip, current_user.id, detail="Only the trip host can end this trip.")

    trip.trip_status = "ended"
    publish_trip_changed(db, trip_id, "ended")
    db.commit()
    db.refresh(trip)
    return trip


# ---------------------------------------------------------------------------
# Sprint 3 — member list, host transfer, and member removal
# ---------------------------------------------------------------------------

@router.get("/{trip_id}/members", response_model=list[TripMemberDetailResponse])
def list_trip_members(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List enrolled members. Only trip members can view this roster."""
    _get_trip_for_member(db, trip_id, current_user.id)
    memberships = (
        db.query(TripMember)
        .options(joinedload(TripMember.user))  # one query, not one per member
        .filter(TripMember.trip_id == trip_id)
        .order_by(TripMember.joined_at.asc(), TripMember.user_id.asc())
        .all()
    )
    return [
        TripMemberDetailResponse(
            trip_id=membership.trip_id,
            user_id=membership.user_id,
            name=membership.user.name,
            role=membership.role.value,
            joined_at=membership.joined_at,
        )
        for membership in memberships
    ]


@router.patch("/{trip_id}/host", response_model=TripResponse)
def transfer_trip_host(
    trip_id: int,
    payload: HostTransferRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Transfer host ownership to an existing member, leaving one host only."""
    # Lock the trip row so concurrent host changes cannot both succeed on PostgreSQL.
    trip = db.query(Trip).filter(Trip.id == trip_id).with_for_update().first()
    if trip is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip not found.")
    _get_trip_for_member(db, trip_id, current_user.id)
    _require_host(trip, current_user.id)

    if payload.new_host_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The selected user is already the trip host.",
        )

    target_membership = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id == payload.new_host_id,
        )
        .with_for_update()
        .first()
    )
    if target_membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The new host must already be a member of this trip.",
        )

    # Normalize every membership role in the same transaction. This repairs any
    # legacy drift and guarantees exactly one host after a successful transfer.
    memberships = (
        db.query(TripMember)
        .filter(TripMember.trip_id == trip_id)
        .with_for_update()
        .all()
    )
    for membership in memberships:
        membership.role = (
            MemberRole.host if membership.user_id == payload.new_host_id else MemberRole.member
        )

    trip.host_id = payload.new_host_id
    publish_trip_changed(db, trip_id, "host_changed")
    db.commit()
    db.refresh(trip)
    return trip


@router.delete(
    "/{trip_id}/members/{member_user_id}",
    response_model=MemberRemovalResponse,
)
def remove_trip_member(
    trip_id: int,
    member_user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Allow the host to remove a regular member; the host cannot remove themself."""
    trip = db.query(Trip).filter(Trip.id == trip_id).with_for_update().first()
    if trip is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip not found.")
    _get_trip_for_member(db, trip_id, current_user.id)
    _require_host(trip, current_user.id)

    if member_user_id == trip.host_id or member_user_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Transfer host ownership before leaving or removing the current host.",
        )

    membership = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id == member_user_id,
        )
        .with_for_update()
        .first()
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The requested user is not a member of this trip.",
        )

    # Removing a member drops them from the trip ledger. With an open balance
    # the others would keep debts that nobody can be paid, so settle first.
    unsettled = member_unsettled_balances(db, trip_id, member_user_id)
    if unsettled:
        amounts = ", ".join(
            f"{currency} {abs(amount):.2f} {'owed to them' if amount > 0 else 'they owe'}"
            for currency, amount in sorted(unsettled.items())
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"This member has an unsettled expense balance ({amounts}). Settle up before removing them.",
        )

    db.delete(membership)
    # Move live GPS to a new channel generation: the removed member's open
    # subscription (authorized when they joined) receives nothing further.
    trip.realtime_epoch = (trip.realtime_epoch or 1) + 1
    publish_trip_changed(db, trip_id, "members_changed")
    db.commit()
    return MemberRemovalResponse(
        message="Trip member removed successfully.",
        removed_user_id=member_user_id,
    )


# ---------------------------------------------------------------------------
# Sprint 3 — RSVP submission, summary, and deadline management
# ---------------------------------------------------------------------------

@router.put("/{trip_id}/rsvp", response_model=MemberResponse, status_code=status.HTTP_200_OK)
def update_my_rsvp(
    trip_id: int,
    payload: RSVPUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit or update the authenticated member's RSVP."""
    return submit_rsvp(db, trip_id, current_user, payload.status)


@router.get("/{trip_id}/rsvp-summary", response_model=TripRSVPSummaryResponse)
def read_rsvp_summary(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return RSVP counts, deadline state, and per-member statuses."""
    return get_trip_rsvp_summary(db, trip_id, current_user)


@router.patch("/{trip_id}/rsvp-deadline", response_model=TripResponse)
def set_rsvp_deadline(
    trip_id: int,
    payload: TripDeadlineUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Allow the trip host to set, extend, or clear the RSVP deadline."""
    return update_rsvp_deadline(db, trip_id, current_user, payload.rsvp_deadline)
