"""SQLAlchemy model for trip transport records."""

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from app.database import Base


class TripTransport(Base):
    """Transport leg record with local departure/arrival timestamps and IANA time zones."""

    __tablename__ = "trip_transports"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    category = Column(String(20), nullable=False)
    departure = Column(DateTime(timezone=False), nullable=False)
    departure_zone = Column(String(100), nullable=False)
    departure_place = Column(String(200))
    arrival = Column(DateTime(timezone=False), nullable=False)
    arrival_zone = Column(String(100), nullable=False)
    arrival_place = Column(String(200))
