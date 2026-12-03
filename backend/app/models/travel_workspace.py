from sqlalchemy import Column, ForeignKey, Integer, JSON, String, UniqueConstraint

from app.database import Base


class TravelRecord(Base):
    __tablename__ = "travel_records"
    __table_args__ = (UniqueConstraint("user_id", "year_key", name="uq_travel_records_user_year"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    year_key = Column(Integer, nullable=True)
    kind = Column(String(16), nullable=False)
    data = Column(JSON, nullable=False)
