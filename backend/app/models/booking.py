from sqlalchemy import Column, Date, ForeignKey, Integer, String, Time

from app.database import Base


class TripBooking(Base):
    __tablename__ = "trip_bookings"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    stop_id = Column(Integer, ForeignKey("itinerary_stops.id", ondelete="SET NULL"), index=True)
    title = Column(String(200), nullable=False)
    category = Column(String(20), nullable=False)
    status = Column(String(20), nullable=False)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date)
    local_time = Column(Time(timezone=False))
    confirmation = Column(String(100))
