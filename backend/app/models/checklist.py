from sqlalchemy import Boolean, Column, Date, ForeignKey, Integer, String, false

from app.database import Base


class TripChecklistItem(Base):
    __tablename__ = "trip_checklist_items"

    id = Column(Integer, primary_key=True)
    trip_id = Column(Integer, ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(20), nullable=False)
    title = Column(String(200), nullable=False)
    assignee_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    due_date = Column(Date)
    quantity = Column(Integer)
    completed = Column(Boolean, nullable=False, default=False, server_default=false())
