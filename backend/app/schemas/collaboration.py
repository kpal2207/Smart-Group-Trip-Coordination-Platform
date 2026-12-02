from datetime import datetime
from typing import Annotated, Self

from pydantic import BaseModel, Field, HttpUrl, StringConstraints, model_validator


PollText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class PollInput(BaseModel):
    question: PollText
    options: list[PollText] = Field(min_length=2, max_length=8)

    @model_validator(mode="after")
    def validate_distinct_options(self) -> Self:
        if len(set(option.casefold() for option in self.options)) != len(self.options):
            raise ValueError("Poll options must be distinct.")
        return self


class PollVoteInput(BaseModel):
    option_index: int = Field(ge=0, le=7)


class PollResponse(BaseModel):
    id: int
    question: str
    options: list[str]
    vote_counts: list[int]
    my_vote: int | None
    closed: bool
    created_at: datetime


class TripNoteInput(BaseModel):
    title: PollText
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)] | None = None
    url: HttpUrl | None = None

    @model_validator(mode="after")
    def validate_content(self) -> Self:
        if not self.body and self.url is None:
            raise ValueError("Enter a note, a link, or both.")
        if self.url and (self.url.username or self.url.password):
            raise ValueError("Links cannot contain credentials.")
        return self


class TripPostResponse(BaseModel):
    id: int
    author_id: int | None
    author: str | None
    title: str | None
    body: str | None
    url: str | None
    created_at: datetime


class TripChatInput(BaseModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
