from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, ForeignKey, Integer, LargeBinary, String, false
from sqlalchemy.orm import deferred

from app.database import Base
from app.models.trip import UTCDateTime


class TripFile(Base):
    __tablename__ = "trip_files"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    uploaded_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    filename = Column(String(200), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    contents = deferred(Column(LargeBinary, nullable=False))
    is_journal_photo = Column(Boolean, server_default=false(), nullable=False)
    uploaded_at = Column(UTCDateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
