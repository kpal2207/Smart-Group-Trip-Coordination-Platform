from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StringConstraints


ChecklistKind = Literal["task", "packing"]


class ChecklistItemInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    assignee_id: PositiveInt | None = None
    due_date: date | None = None
    quantity: int | None = Field(default=None, ge=1, le=999)


class ChecklistItemResponse(ChecklistItemInput):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: ChecklistKind
    completed: bool


class ChecklistCompletion(BaseModel):
    completed: bool
