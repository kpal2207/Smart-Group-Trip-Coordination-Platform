"""
Business logic for Trip creation and joining.

All ownership is established server-side from the authenticated user's ID;
no user-supplied host_id is ever trusted.
"""

from datetime import datetime, timezone
import secrets
import string

from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.models.trip import Trip, TripMember, MemberRole, RSVPStatus
from app.models.user import User
from app.schemas.trip import (
    TripCreate,
    RSVPMemberDetail,
    RSVPSummaryCounts,
    TripRSVPSummaryResponse,
)
from app.services.trip_join_rate_limit import enforce_trip_join_rate_limit


def _to_utc(dt: datetime | None) -> datetime | None:
    """Normalize an aware or naive datetime to timezone-aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None or dt.utcoffset() is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

_CODE_ALPHABET = string.ascii_uppercase + string.digits  # 36 chars → ~2.8 T combos


def _generate_trip_code(length: int = 8) -> str:
    """Return a cryptographically-random uppercase alphanumeric code."""
    return "".join(secrets.choice(_CODE_ALPHABET) for _ in range(length))


def _unique_trip_code(db: Session, max_attempts: int = 10) -> str:
    """Generate a trip code guaranteed to be unique in the database."""
    for _ in range(max_attempts):
        code = _generate_trip_code()
        if not db.query(Trip).filter(Trip.trip_code == code).first():
            return code
    raise RuntimeError("Failed to generate a unique trip code — please retry.")


# ---------------------------------------------------------------------------
# Trip creation
# ---------------------------------------------------------------------------

def create_trip(db: Session, trip_data: TripCreate, host: User) -> Trip:
    """
    Create a new Trip and add the host as the first TripMember (role=host).

    The host_id is taken from the authenticated user object, never from
    the request body.
    """
    code = _unique_trip_code(db)

    trip = Trip(
        title=trip_data.title,
        description=trip_data.description,
        destination=trip_data.destination,
        start_date=trip_data.start_date,
        end_date=trip_data.end_date,
        rsvp_deadline=_to_utc(trip_data.rsvp_deadline),
        host_id=host.id,
        trip_code=code,
    )
    db.add(trip)
    db.flush()  # assign trip.id without committing yet

    # Automatically enrol the creator as host member
    host_membership = TripMember(
        trip_id=trip.id,
        user_id=host.id,
        role=MemberRole.host,
    )
    db.add(host_membership)
    db.commit()
    db.refresh(trip)
    return trip


# ---------------------------------------------------------------------------
# Trip joining
# ---------------------------------------------------------------------------

def join_trip_by_code(db: Session, trip_code: str, current_user: User) -> tuple[Trip, TripMember]:
    """
    Add *current_user* to the trip identified by *trip_code*.

    Returns (trip, membership).

    Raises:
        404 — trip code not found
        409 — user is already a member
    """
    # Both POST /trips/join and GET /trips/join/{code} reach this shared service.
    # Count invalid as well as valid attempts to make code guessing expensive.
    enforce_trip_join_rate_limit(current_user.id)

    trip = db.query(Trip).filter(Trip.trip_code == trip_code.upper()).first()
    if trip is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found. Check the code and try again.",
        )

    existing = (
        db.query(TripMember)
        .filter(TripMember.trip_id == trip.id, TripMember.user_id == current_user.id)
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You are already a member of this trip.",
        )

    membership = TripMember(
        trip_id=trip.id,
        user_id=current_user.id,
        role=MemberRole.member,
    )
    db.add(membership)
    db.commit()
    db.refresh(membership)
    db.refresh(trip)
    return trip, membership


# ---------------------------------------------------------------------------
# RSVP & Deadline Enforcement (Sprint 3)
# ---------------------------------------------------------------------------

def is_rsvp_deadline_passed(trip: Trip, now: datetime | None = None) -> bool:
    """Return True if the trip has an RSVP deadline and *now* (UTC) is past it."""
    if trip.rsvp_deadline is None:
        return False
    current = _to_utc(now) if now is not None else datetime.now(timezone.utc)
    deadline = _to_utc(trip.rsvp_deadline)
    return current > deadline


def _get_trip_and_membership(db: Session, trip_id: int, user_id: int) -> tuple[Trip, TripMember]:
    """Fetch (trip, membership) or raise 404 if the trip doesn't exist or user is not a member."""
    row = (
        db.query(Trip, TripMember)
        .join(TripMember, TripMember.trip_id == Trip.id)
        .filter(Trip.id == trip_id, TripMember.user_id == user_id)
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found or you are not a member.",
        )
    return row


def submit_rsvp(
    db: Session,
    trip_id: int,
    current_user: User,
    rsvp_status: str,
    now: datetime | None = None,
) -> TripMember:
    """Submit or update a member's RSVP status, enforcing the trip's RSVP deadline."""
    trip, membership = _get_trip_and_membership(db, trip_id, current_user.id)

    if is_rsvp_deadline_passed(trip, now=now):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="RSVP deadline has passed. Responses are locked.",
        )

    current_utc = _to_utc(now) if now is not None else datetime.now(timezone.utc)
    membership.rsvp_status = RSVPStatus(rsvp_status)
    membership.rsvp_updated_at = current_utc
    db.commit()
    db.refresh(membership)
    return membership


def update_rsvp_deadline(
    db: Session,
    trip_id: int,
    current_user: User,
    rsvp_deadline: datetime | None,
) -> Trip:
    """Allow the trip host to set, extend, or clear the RSVP deadline."""
    trip = db.query(Trip).filter(Trip.id == trip_id).first()
    if trip is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found.",
        )
    if trip.host_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the trip host can update the RSVP deadline.",
        )

    trip.rsvp_deadline = _to_utc(rsvp_deadline)
    db.commit()
    db.refresh(trip)
    return trip


def get_trip_rsvp_summary(
    db: Session,
    trip_id: int,
    current_user: User,
    now: datetime | None = None,
) -> TripRSVPSummaryResponse:
    """Return aggregate RSVP counts, deadline state, and member RSVP breakdown."""
    trip, my_membership = _get_trip_and_membership(db, trip_id, current_user.id)

    rows = (
        db.query(TripMember, User)
        .join(User, User.id == TripMember.user_id)
        .filter(TripMember.trip_id == trip_id)
        .order_by(TripMember.joined_at.asc())
        .all()
    )

    counts = {"going": 0, "maybe": 0, "declined": 0, "pending": 0}
    members_detail: list[RSVPMemberDetail] = []

    for member, user in rows:
        status_val = member.rsvp_status.value if hasattr(member.rsvp_status, "value") else str(member.rsvp_status)
        if status_val in counts:
            counts[status_val] += 1
        role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
        members_detail.append(
            RSVPMemberDetail(
                user_id=user.id,
                name=user.name,
                role=role_val,
                rsvp_status=status_val,
                rsvp_updated_at=member.rsvp_updated_at,
                joined_at=member.joined_at,
            )
        )

    my_status_val = (
        my_membership.rsvp_status.value
        if hasattr(my_membership.rsvp_status, "value")
        else str(my_membership.rsvp_status)
    )

    return TripRSVPSummaryResponse(
        trip_id=trip.id,
        rsvp_deadline=trip.rsvp_deadline,
        is_deadline_passed=is_rsvp_deadline_passed(trip, now=now),
        my_rsvp_status=my_status_val,
        counts=RSVPSummaryCounts(
            total_members=len(rows),
            going=counts["going"],
            maybe=counts["maybe"],
            declined=counts["declined"],
            pending=counts["pending"],
        ),
        members=members_detail,
    )
