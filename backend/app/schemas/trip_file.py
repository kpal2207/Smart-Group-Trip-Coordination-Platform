from datetime import datetime

from pydantic import BaseModel, ConfigDict


class TripFileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str
    uploaded_by: int | None
    size_bytes: int
    is_journal_photo: bool
    uploaded_at: datetime
