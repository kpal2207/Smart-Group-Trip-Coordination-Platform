from datetime import datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, Column, ForeignKey, Integer, LargeBinary, String, UniqueConstraint, false
from sqlalchemy.orm import deferred

from app.database import Base
from app.models.trip import UTCDateTime


class TripFile(Base):
    """Metadata and ownership for a trip document or journal photo.

    The bytes live either in `contents` (original PostgreSQL storage) or in the
    private Supabase Storage bucket at `storage_path`, never both.
    """

    __tablename__ = "trip_files"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    uploaded_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    filename = Column(String(200), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    content_type = Column(String(100))
    contents = deferred(Column(LargeBinary, nullable=True))
    storage_path = Column(String(300))
    is_journal_photo = Column(Boolean, server_default=false(), nullable=False)
    uploaded_at = Column(UTCDateTime, default=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        UniqueConstraint("storage_path", name="uq_trip_files_storage_path"),
        CheckConstraint(
            "(contents IS NULL) <> (storage_path IS NULL)", name="ck_trip_files_single_location",
        ),
    )
