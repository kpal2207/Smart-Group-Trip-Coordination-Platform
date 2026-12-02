from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_visible_trip_membership
from app.dependencies.trip_collaboration_access import require_open_trip_member, require_trip_plan_editor
from app.models.collaboration import TripPoll, TripPollVote, TripPost
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.collaboration import PollInput, PollResponse, PollVoteInput, TripChatInput, TripNoteInput, TripPostResponse
from app.services.trip_notifications import notify_other_members


router = APIRouter(prefix="/trips/{trip_id}/collaboration", tags=["Collaboration"])


def _get_poll(db: Session, trip_id: int, poll_id: int) -> TripPoll:
    poll = db.scalar(select(TripPoll).where(TripPoll.trip_id == trip_id, TripPoll.id == poll_id))
    if poll is None:
        raise HTTPException(status_code=404, detail="Poll not found.")
    return poll


@router.get("/polls", response_model=list[PollResponse])
def list_polls(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    polls = db.scalars(select(TripPoll).where(TripPoll.trip_id == trip_id).order_by(TripPoll.id.desc())).all()
    counts = {poll.id: [0] * len(poll.options) for poll in polls}
    totals = db.execute(
        select(TripPollVote.poll_id, TripPollVote.option_index, func.count())
        .join(TripPoll, TripPoll.id == TripPollVote.poll_id)
        .join(TripMember, and_(TripMember.trip_id == TripPoll.trip_id, TripMember.user_id == TripPollVote.user_id))
        .where(TripPoll.trip_id == trip_id)
        .group_by(TripPollVote.poll_id, TripPollVote.option_index)
    )
    for poll_id, index, count in totals:
        if poll_id in counts and 0 <= index < len(counts[poll_id]):
            counts[poll_id][index] = count
    my_votes = dict(
        db.execute(
            select(TripPollVote.poll_id, TripPollVote.option_index)
            .join(TripPoll, TripPoll.id == TripPollVote.poll_id)
            .where(TripPoll.trip_id == trip_id, TripPollVote.user_id == user.id)
        ).all()
    )
    return [
        PollResponse(
            id=poll.id,
            question=poll.question,
            options=poll.options,
            vote_counts=counts[poll.id],
            my_vote=my_votes.get(poll.id),
            closed=poll.closed,
            created_at=poll.created_at,
        )
        for poll in polls
    ]


@router.post("/polls", status_code=status.HTTP_201_CREATED)
def create_poll(payload: PollInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    poll = TripPoll(trip_id=trip.id, **payload.model_dump())
    db.add(poll)
    db.flush()
    poll_id = poll.id
    notify_other_members(db, trip.id, trip.host_id, "trip_poll_opened", f"New trip poll: {poll.question}")
    db.commit()
    return {"id": poll_id}


@router.put("/polls/{poll_id}/vote", status_code=status.HTTP_204_NO_CONTENT)
def vote(
    poll_id: int,
    payload: PollVoteInput,
    trip: Trip = Depends(require_open_trip_member),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    poll = _get_poll(db, trip.id, poll_id)
    if poll.closed:
        raise HTTPException(status_code=409, detail="This poll is closed.")
    if payload.option_index >= len(poll.options):
        raise HTTPException(status_code=422, detail="Choose an option from this poll.")
    ballot = db.get(TripPollVote, (poll.id, user.id))
    if ballot is None:
        ballot = TripPollVote(poll_id=poll.id, user_id=user.id)
        db.add(ballot)
    ballot.option_index = payload.option_index
    db.commit()


@router.put("/polls/{poll_id}/close", status_code=status.HTTP_204_NO_CONTENT)
def close_poll(poll_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    poll = _get_poll(db, trip.id, poll_id)
    if not poll.closed:
        poll.closed = True
        notify_other_members(db, trip.id, trip.host_id, "trip_poll_closed", f"Trip poll closed: {poll.question}")
        db.commit()


def _post_response(post: TripPost, author: str | None) -> TripPostResponse:
    return TripPostResponse(
        id=post.id,
        author_id=post.author_id,
        author=author,
        title=post.title,
        body=post.body,
        url=post.url,
        created_at=post.created_at,
    )


def _posts(db: Session, trip_id: int, kind: str):
    return (
        select(TripPost, User.name)
        .outerjoin(User, User.id == TripPost.author_id)
        .where(TripPost.trip_id == trip_id, TripPost.kind == kind)
        .order_by(TripPost.id.desc())
    )


@router.get("/notes", response_model=list[TripPostResponse])
def list_notes(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return [_post_response(post, author) for post, author in db.execute(_posts(db, trip_id, "note"))]


@router.post("/notes", response_model=TripPostResponse, status_code=status.HTTP_201_CREATED)
def add_note(
    payload: TripNoteInput,
    trip: Trip = Depends(require_open_trip_member),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    note = TripPost(trip_id=trip.id, author_id=user.id, kind="note", **payload.model_dump(mode="json"))
    db.add(note)
    db.flush()
    result = _post_response(note, user.name)
    notify_other_members(db, trip.id, user.id, "trip_note_shared", f"{user.name} shared a trip note: {note.title}")
    db.commit()
    return result


@router.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(
    note_id: int,
    trip: Trip = Depends(require_open_trip_member),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    note = db.scalar(select(TripPost).where(TripPost.trip_id == trip.id, TripPost.kind == "note", TripPost.id == note_id))
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    if user.id not in (trip.host_id, note.author_id):
        raise HTTPException(status_code=403, detail="Only the author or host can delete the note.")
    db.delete(note)
    db.commit()


@router.get("/chat", response_model=list[TripPostResponse])
def list_chat_messages(
    trip_id: int,
    before_id: int | None = Query(default=None, gt=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    require_visible_trip_membership(db, trip_id, user.id)
    query = _posts(db, trip_id, "chat")
    if before_id is not None:
        query = query.where(TripPost.id < before_id)
    return [_post_response(post, author) for post, author in db.execute(query.limit(50))]


@router.post("/chat", response_model=TripPostResponse, status_code=status.HTTP_201_CREATED)
def send_chat_message(
    payload: TripChatInput,
    trip: Trip = Depends(require_open_trip_member),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    first = db.scalar(select(TripPost.id).where(TripPost.trip_id == trip.id, TripPost.kind == "chat").limit(1)) is None
    message = TripPost(trip_id=trip.id, author_id=user.id, kind="chat", body=payload.body)
    db.add(message)
    db.flush()
    result = _post_response(message, user.name)
    if first:
        notify_other_members(db, trip.id, user.id, "trip_chat_started", f"{user.name} started the trip chat.")
    db.commit()
    return result
