"""SQLAlchemy model for SOS emergency alerts."""
from datetime import datetime, timezone
import enum
from sqlalchemy import (
    Column, Integer, Text, Float,
    ForeignKey, Enum as SAEnum, Index
)
from sqlalchemy.orm import relationship

from app.database import Base
from app.models.trip import UTCDateTime


class SOSStatus(str, enum.Enum):
    active = "active"
    resolved = "resolved"
    cancelled = "cancelled"


class SOSAlert(Base):
    """An emergency SOS broadcast created by an enrolled trip member."""

    __tablename__ = "sos_alerts"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    status = Column(SAEnum(SOSStatus), default=SOSStatus.active, nullable=False, index=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    message = Column(Text, nullable=True)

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
    resolved_at = Column(UTCDateTime(timezone_aware=False), nullable=True)

    __table_args__ = (
        Index("ix_sos_alerts_trip_id_status", "trip_id", "status"),
        Index("ix_sos_alerts_created_at", "created_at"),
    )

    trip = relationship("Trip", foreign_keys=[trip_id])
    user = relationship("User", foreign_keys=[user_id])
