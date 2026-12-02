from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.expense import Notification
from app.models.trip import TripMember


def notify_other_members(db: Session, trip_id: int, actor_id: int, event: str, message: str) -> None:
    member_ids = db.scalars(
        select(TripMember.user_id).where(
            TripMember.trip_id == trip_id,
            TripMember.user_id != actor_id,
        )
    )
    db.add_all(
        Notification(
            user_id=member_id,
            trip_id=trip_id,
            message=message,
            notification_type=event,
        )
        for member_id in member_ids
    )
