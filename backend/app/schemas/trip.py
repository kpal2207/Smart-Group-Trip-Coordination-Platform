"""
Pydantic schemas for Trip creation, join, and responses.
"""

from datetime import date, datetime, timezone
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.trip_lifecycle import trip_end_reason

def _ensure_utc(dt: datetime | None) -> datetime | None:
    """Ensure datetimes returned in API responses carry an explicit UTC timezone."""
    if dt is None:
        return None
    if dt.tzinfo is None or dt.utcoffset() is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)
class TripCreate(BaseModel):
    """Fields required to create a new trip."""

    title: str
    description: str | None = None
    destination: str
    start_date: date
    end_date: date
    rsvp_deadline: datetime | None = None

    @field_validator("title")
    @classmethod
    def title_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Title cannot be empty")
        if len(v) > 200:
            raise ValueError("Title must be at most 200 characters")
        return v.strip()

    @field_validator("destination")
    @classmethod
    def destination_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Destination cannot be empty")
        if len(v) > 200:
            raise ValueError("Destination must be at most 200 characters")
        return v.strip()

    @field_validator("end_date")
    @classmethod
    def end_after_start(cls, v: date, info) -> date:
        start = info.data.get("start_date")
        if start and v < start:
            raise ValueError("end_date must be on or after start_date")
        return v

class MeetingPointUpdate(BaseModel):
    """Payload for updating a trip's meeting point coordinates and name."""

    meeting_point_name: str = Field(min_length=1, max_length=200)
    meeting_point_lat: float = Field(ge=-90, le=90)
    meeting_point_lng: float = Field(ge=-180, le=180)

    @field_validator("meeting_point_name")
    @classmethod
    def validate_meeting_point_name(cls, value: str) -> str:
        name = value.strip()
        if not name:
            raise ValueError("Meeting point name cannot be blank")
        return name


class TripResponse(BaseModel):
    """Trip data returned to the client."""

    id: int
    title: str
    description: str | None
    destination: str
    start_date: date
    end_date: date
    host_id: int
    trip_code: str
    created_at: datetime
    meeting_point_name: str | None = None
    meeting_point_lat: float | None = None
    meeting_point_lng: float | None = None
    rsvp_deadline: datetime | None = None
    trip_status: str = "active"
    # Part of the private convoy channel name; changes when a member is removed.
    realtime_epoch: int = 1

    model_config = ConfigDict(from_attributes=True)

    @field_validator("realtime_epoch", mode="before")
    @classmethod
    def default_unflushed_epoch(cls, v):
        return 1 if v is None else v

    @field_validator("rsvp_deadline", mode="after")
    @classmethod
    def serialize_deadline_utc(cls, v: datetime | None) -> datetime | None:
        return _ensure_utc(v)

    @computed_field
    @property
    def status(self) -> str:
        reason = trip_end_reason(self.trip_status, self.end_date, today=datetime.now(timezone.utc).date())
        return "ended" if reason else "active"


class TripJoin(BaseModel):
    """Payload for joining a trip by code."""

    trip_code: str


class MemberResponse(BaseModel):
    """Membership data returned to the client."""

    trip_id: int
    user_id: int
    role: str
    rsvp_status: str = "pending"
    rsvp_updated_at: datetime | None = None
    joined_at: datetime

    model_config = ConfigDict(from_attributes=True)


class JoinResponse(BaseModel):
    """Response after successfully joining a trip."""

    message: str
    trip: TripResponse
    membership: MemberResponse


class HostTransferRequest(BaseModel):
    """Request to transfer host ownership to an existing trip member."""

    new_host_id: int = Field(gt=0)


class TripMemberDetailResponse(BaseModel):
    """Safe member details used by the trip member-management panel."""

    trip_id: int
    user_id: int
    name: str
    role: str
    joined_at: datetime


class MemberRemovalResponse(BaseModel):
    """Confirmation returned after a member is removed."""

    message: str
    removed_user_id: int


class RSVPUpdate(BaseModel):
    """Payload for submitting or updating a member's RSVP response."""

    status: Literal["going", "maybe", "declined"]


class TripDeadlineUpdate(BaseModel):
    """Payload for host-only RSVP deadline updates."""

    rsvp_deadline: datetime | None = None


class RSVPMemberDetail(BaseModel):
    """Per-member RSVP details returned in the trip RSVP summary."""

    user_id: int
    name: str
    role: str
    rsvp_status: str
    rsvp_updated_at: datetime | None = None
    joined_at: datetime


class RSVPSummaryCounts(BaseModel):
    """Aggregate RSVP counts for a trip."""

    total_members: int
    going: int
    maybe: int
    declined: int
    pending: int


class TripRSVPSummaryResponse(BaseModel):
    """Complete RSVP summary, deadline state, and member breakdown for a trip."""

    trip_id: int
    rsvp_deadline: datetime | None = None
    is_deadline_passed: bool
    my_rsvp_status: str
    counts: RSVPSummaryCounts
    members: list[RSVPMemberDetail]

    @field_validator("rsvp_deadline", mode="after")
    @classmethod
    def serialize_deadline_utc(cls, v: datetime | None) -> datetime | None:
        return _ensure_utc(v)
