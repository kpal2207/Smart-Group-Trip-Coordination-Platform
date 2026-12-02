"""A dated stop on a trip's shared plan."""

from sqlalchemy import CheckConstraint, Column, Date, Float, ForeignKey, Integer, String, Text, Time, UniqueConstraint

from app.database import Base


class ItineraryStop(Base):
    __tablename__ = "itinerary_stops"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False)
    stop_date = Column(Date, nullable=False)
    position = Column(Integer, nullable=False)
    title = Column(String(200), nullable=False)
    local_time = Column(Time(timezone=False), nullable=True)
    location = Column(String(200), nullable=True)
    notes = Column(Text, nullable=True)
    kind = Column(String(12), nullable=False, default="stop", server_default="stop")
    route_details = Column(Text)
    saved_place_id = Column(Integer, ForeignKey("saved_places.id", name="fk_itinerary_saved_place", ondelete="SET NULL"), index=True)
    latitude = Column(Float)
    longitude = Column(Float)

    __table_args__ = (
        UniqueConstraint("trip_id", "stop_date", "position", name="uq_itinerary_stop_position"),
        CheckConstraint("position >= 0", name="ck_itinerary_stop_position"),
    )


class SavedPlace(Base):
    """A place members can view even before it is scheduled."""

    __tablename__ = "saved_places"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(200), nullable=False)
    location = Column(String(200))
    category = Column(String(20), nullable=False)
    latitude = Column(Float)
    longitude = Column(Float)


class TripNextStop(Base):
    """The scheduled stop currently used as a trip's meeting point."""

    __tablename__ = "trip_next_stops"

    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    stop_id = Column(Integer, ForeignKey("itinerary_stops.id", ondelete="CASCADE"), nullable=False)
