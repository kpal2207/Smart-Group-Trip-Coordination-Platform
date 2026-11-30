"""
Trip API router — Sprint 1 endpoints.

All endpoints require a valid JWT (get_current_user dependency).
The trip code produced on creation can be shared as a link or entered manually;
both flows resolve to the same join endpoint.

Prefix:  /trips
Tags:    Trips
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models.expense import Notification
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.routing import RouteRequest, RouteResponse
from app.schemas.trip import (
    TripCreate,
    TripResponse,
    TripJoin,
    JoinResponse,
    MemberResponse,
    RSVPUpdate,
    TripDeadlineUpdate,
    TripRSVPSummaryResponse,
    MeetingPointUpdate,
)
from app.services.routing import get_driving_route
from app.services.trip import (
    create_trip,
    join_trip_by_code,
    submit_rsvp,
    update_rsvp_deadline,
    get_trip_rsvp_summary,
)

router = APIRouter(prefix="/trips", tags=["Trips"])


def _build_join_response(trip: Trip, membership: TripMember) -> JoinResponse:
    """Shared helper to build the JoinResponse from a trip and membership."""
    return JoinResponse(
        message="Successfully joined the trip.",
        trip=TripResponse.model_validate(trip),
        membership=MemberResponse.model_validate(membership),
    )


# ---------------------------------------------------------------------------
# POST /trips  — create a new trip
# ---------------------------------------------------------------------------

@router.post("/", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
def create_new_trip(
    trip_data: TripCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a new trip. The authenticated user automatically becomes the host.

    A unique 8-character trip code is generated server-side and returned
    in the response. Share it (or a link containing it) with others so they
    can join.
    """
    trip = create_trip(db, trip_data, current_user)
    return trip


# ---------------------------------------------------------------------------
# POST /trips/join  — join via JSON body  {"trip_code": "ABC12345"}
# ---------------------------------------------------------------------------

@router.post("/join", response_model=JoinResponse, status_code=status.HTTP_200_OK)
def join_trip(
    payload: TripJoin,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Join a trip using its unique code.

    Returns the trip details and the new membership record.
    Rejects duplicate memberships (409) and invalid codes (404).
    """
    trip, membership = join_trip_by_code(db, payload.trip_code, current_user)
    return _build_join_response(trip, membership)


# ---------------------------------------------------------------------------
# GET /trips/join/{trip_code}  — join via shareable link
#
# Frontend route: /trips/join/<code>  →  GET /trips/join/<code>
# This resolves the code and performs the join, consistent with the link
# the host shares.  The frontend can also POST to /trips/join with the code;
# both routes call the same service function.
# ---------------------------------------------------------------------------

@router.get("/join/{trip_code}", response_model=JoinResponse, status_code=status.HTTP_200_OK)
def join_trip_via_link(
    trip_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Join a trip by following a shareable link that contains the code.

    Functionally identical to POST /trips/join — the frontend can redirect
    the user here after they click the shared link.
    """
    trip, membership = join_trip_by_code(db, trip_code, current_user)
    return _build_join_response(trip, membership)


# ---------------------------------------------------------------------------
# GET /trips/  — list trips for the current user
# ---------------------------------------------------------------------------

@router.get("/", response_model=list[TripResponse])
def list_my_trips(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return all trips the authenticated user belongs to (as host or member).
    """
    trips = (
        db.query(Trip)
        .join(TripMember, TripMember.trip_id == Trip.id)
        .filter(TripMember.user_id == current_user.id)
        .all()
    )
    return trips


# ---------------------------------------------------------------------------
# GET /trips/{trip_id}  — get a single trip by ID
# ---------------------------------------------------------------------------

@router.get("/{trip_id}", response_model=TripResponse)
def get_trip(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return details for a single trip the user is a member of.
    """
    trip = (
        db.query(Trip)
        .join(TripMember, TripMember.trip_id == Trip.id)
        .filter(Trip.id == trip_id, TripMember.user_id == current_user.id)
        .first()
    )
    if trip is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found or you are not a member.",
        )
    return trip


# ---------------------------------------------------------------------------
# POST /trips/{trip_id}/route — driving geometry with a straight-line fallback
# ---------------------------------------------------------------------------

@router.post("/{trip_id}/route", response_model=RouteResponse, dependencies=[Depends(get_trip)])
async def get_trip_route(payload: RouteRequest) -> RouteResponse:
    """Compute a route between two coordinates supplied by a trip member."""
    return await get_driving_route(payload)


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
    trip = db.query(Trip).filter(Trip.id == trip_id).first()
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    if trip.host_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the trip host can update the meeting point.",
        )

    trip.meeting_point_name = payload.meeting_point_name
    trip.meeting_point_lat = payload.meeting_point_lat
    trip.meeting_point_lng = payload.meeting_point_lng
    members = (
        db.query(TripMember)
        .filter(
            TripMember.trip_id == trip_id,
            TripMember.user_id != current_user.id,
        )
        .all()
    )
    for member in members:
        db.add(
            Notification(
                user_id=member.user_id,
                trip_id=trip_id,
                message=f"Meeting point updated to {payload.meeting_point_name}.",
                notification_type="meeting_point_updated",
            )
        )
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
    trip = db.query(Trip).filter(Trip.id == trip_id).first()
    if trip is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    if trip.host_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the trip host can end this trip.",
        )
    trip.trip_status = "ended"
    db.commit()
    db.refresh(trip)
    return trip


# ---------------------------------------------------------------------------
# PUT /trips/{trip_id}/rsvp  — submit or update member RSVP
# ---------------------------------------------------------------------------

@router.put("/{trip_id}/rsvp", response_model=MemberResponse, status_code=status.HTTP_200_OK)
def update_my_rsvp(
    trip_id: int,
    payload: RSVPUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit or update the authenticated member's RSVP ('going', 'maybe', 'declined').
    Rejects responses with 400 Bad Request once the trip's rsvp_deadline has passed.
    """
    return submit_rsvp(db, trip_id, current_user, payload.status)


# ---------------------------------------------------------------------------
# GET /trips/{trip_id}/rsvp-summary  — host & member RSVP summary
# ---------------------------------------------------------------------------

@router.get("/{trip_id}/rsvp-summary", response_model=TripRSVPSummaryResponse)
def read_rsvp_summary(
    trip_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return RSVP counts (going, maybe, declined, pending), deadline state,
    and per-member RSVP statuses for a trip.
    """
    return get_trip_rsvp_summary(db, trip_id, current_user)


# ---------------------------------------------------------------------------
# PATCH /trips/{trip_id}/rsvp-deadline  — host-only RSVP deadline update
# ---------------------------------------------------------------------------

@router.patch("/{trip_id}/rsvp-deadline", response_model=TripResponse)
def set_rsvp_deadline(
    trip_id: int,
    payload: TripDeadlineUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Allow the trip host to set, extend, or clear the trip's RSVP deadline.
    """
    return update_rsvp_deadline(db, trip_id, current_user, payload.rsvp_deadline)
