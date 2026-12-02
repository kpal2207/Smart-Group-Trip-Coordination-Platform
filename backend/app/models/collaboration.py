from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, ForeignKey, Index, Integer, JSON, String, Text, false

from app.database import Base
from app.models.trip import UTCDateTime


class TripPoll(Base):
    __tablename__ = "trip_polls"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    question = Column(String(200), nullable=False)
    options = Column(JSON, nullable=False)
    closed = Column(Boolean, nullable=False, default=False, server_default=false())
    created_at = Column(UTCDateTime, nullable=False, default=lambda: datetime.now(timezone.utc))


class TripPollVote(Base):
    __tablename__ = "trip_poll_votes"

    poll_id = Column(Integer, ForeignKey("trip_polls.id", ondelete="CASCADE"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    option_index = Column(Integer, nullable=False)


class TripPost(Base):
    __tablename__ = "trip_posts"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    author_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    kind = Column(String(12), nullable=False)
    title = Column(String(200))
    body = Column(Text)
    url = Column(String(2083))
    created_at = Column(UTCDateTime, nullable=False, default=lambda: datetime.now(timezone.utc))

    __table_args__ = (Index("ix_trip_posts_trip_kind_id", "trip_id", "kind", "id"),)
