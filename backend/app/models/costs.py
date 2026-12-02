from sqlalchemy import Column, ForeignKey, Integer, Numeric, String

from app.database import Base


class TripSpendingCap(Base):
    """A trip host's spending limit for one currency."""

    __tablename__ = "trip_spending_caps"

    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    currency = Column(String(3), primary_key=True)
    amount = Column(Numeric(12, 2), nullable=False)
