from sqlalchemy import Column, Date, ForeignKey, Integer, JSON, String, Text
from app.database import Base


class TripJournalEntry(Base):
    __tablename__ = "trip_journal_entries"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    entry_date = Column(Date, nullable=False)
    title = Column(String(200), nullable=False)
    notes = Column(Text, nullable=False)
    photo_ids = Column(JSON, nullable=False)
