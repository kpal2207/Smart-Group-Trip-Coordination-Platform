"""
SQLAlchemy models for Trip and TripMember.

Trip      — represents a planned group trip.
TripMember — join table recording who belongs to which trip and their role.
"""

from datetime import datetime, timezone
from sqlalchemy import (
    Column, Integer, String, Text, Date, DateTime,
    ForeignKey, UniqueConstraint, Enum as SAEnum,
    Numeric, CheckConstraint, TypeDecorator, Index
)
import enum
from sqlalchemy.orm import relationship

from app.database import Base


class UTCDateTime(TypeDecorator):
    """Store timestamps as UTC and restore UTC awareness on SQLite reads."""

    impl = DateTime
    cache_ok = True

    def __init__(self, timezone_aware: bool = True):
        # Existing timestamp-without-time-zone columns store UTC without metadata.
        self.timezone_aware = timezone_aware
        super().__init__(timezone=timezone_aware)

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        utc_value = self._as_utc(value)
        return utc_value if self.timezone_aware else utc_value.replace(tzinfo=None)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return self._as_utc(value)

    @staticmethod
    def _as_utc(value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class MemberRole(str, enum.Enum):
    """Role of a user within a trip."""
    host = "host"
    member = "member"


class RSVPStatus(str, enum.Enum):
    """RSVP response status for a trip member."""
    pending = "pending"
    going = "going"
    maybe = "maybe"
    declined = "declined"


class TripStatus(str, enum.Enum):
    """Lifecycle status of a trip."""
    active = "active"
    ended = "ended"


class Trip(Base):
    """A group trip created by one user (the host)."""

    __tablename__ = "trips"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)

    # Trip details
    title       = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    destination = Column(String(200), nullable=False)
    start_date  = Column(Date, nullable=False)
    end_date    = Column(Date, nullable=False)

    # Creator / host (never trust user-supplied value — set server-side)
    host_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    # Unique 8-char alphanumeric code used to join the trip
    trip_code = Column(String(8), unique=True, nullable=False, index=True)

    # Sprint 3 additions: Meeting point, RSVP deadline, and trip status
    meeting_point_name = Column(String(200), nullable=True)
    meeting_point_lat  = Column(Numeric(precision=10, scale=8), nullable=True)
    meeting_point_lng  = Column(Numeric(precision=11, scale=8), nullable=True)
    rsvp_deadline      = Column(UTCDateTime, nullable=True)
    trip_status        = Column(
        String(20),
        default=TripStatus.active.value,
        server_default="active",
        nullable=False,
    )
    # Realtime channel generation for live GPS. Incremented when a member is
    # removed so their already-open convoy subscription stops receiving data.
    realtime_epoch     = Column(Integer, default=1, server_default="1", nullable=False)

    created_at = Column(
        UTCDateTime(timezone_aware=False),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = Column(
        UTCDateTime(timezone_aware=False),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    __table_args__ = (
        CheckConstraint(
            "meeting_point_lat IS NULL OR (meeting_point_lat >= -90 AND meeting_point_lat <= 90)",
            name="ck_trips_meeting_point_latitude_range",
        ),
        CheckConstraint(
            "meeting_point_lng IS NULL OR (meeting_point_lng >= -180 AND meeting_point_lng <= 180)",
            name="ck_trips_meeting_point_longitude_range",
        ),
        CheckConstraint(
            "trip_status IN ('active', 'ended')",
            name="ck_trips_status_valid",
        ),
        CheckConstraint("realtime_epoch >= 1", name="ck_trips_realtime_epoch_positive"),
        Index("ix_trips_trip_status", "trip_status"),
        Index("ix_trips_created_at", "created_at"),
    )

    # Relationships
    host    = relationship("User", foreign_keys=[host_id])
    members = relationship("TripMember", back_populates="trip", cascade="all, delete-orphan")


class TripMember(Base):
    """Membership record linking a User to a Trip."""

    __tablename__ = "trip_members"

    id      = Column(Integer, primary_key=True, autoincrement=True, index=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role    = Column(SAEnum(MemberRole), default=MemberRole.member, nullable=False)
    rsvp_status     = Column(SAEnum(RSVPStatus), default=RSVPStatus.pending, nullable=False)
    rsvp_updated_at = Column(UTCDateTime, nullable=True)

    joined_at = Column(
        UTCDateTime(timezone_aware=False),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Prevent duplicate memberships at the DB level
    __table_args__ = (
        UniqueConstraint("trip_id", "user_id", name="uq_trip_member"),
        Index("ix_trip_members_trip_id_rsvp_status", "trip_id", "rsvp_status"),
    )

    # Relationships
    trip = relationship("Trip", back_populates="members")
    user = relationship("User")
