from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip_member, require_visible_trip_membership
from app.dependencies.trip_collaboration_access import require_open_trip_member, require_trip_plan_editor
from app.models.checklist import TripChecklistItem
from app.models.trip import Trip
from app.models.user import User
from app.schemas.checklist import ChecklistCompletion, ChecklistItemInput, ChecklistItemResponse, ChecklistKind


router = APIRouter(prefix="/trips/{trip_id}/lists/{kind}", tags=["Trip lists"])


def _get_item(db: Session, trip_id: int, item_id: int, kind: ChecklistKind) -> TripChecklistItem:
    item = db.scalar(
        select(TripChecklistItem).where(
            TripChecklistItem.trip_id == trip_id,
            TripChecklistItem.kind == kind,
            TripChecklistItem.id == item_id,
        )
    )
    if item is None:
        raise HTTPException(status_code=404, detail="List item not found.")
    return item


def _save_item(db: Session, trip: Trip, item: TripChecklistItem, payload: ChecklistItemInput) -> ChecklistItemResponse:
    if item.kind == "packing" and (payload.quantity is None or payload.assignee_id is None or payload.due_date is not None):
        raise HTTPException(status_code=422, detail="Packing items require a quantity and designated bringer.")
    if item.kind == "task" and payload.quantity is not None:
        raise HTTPException(status_code=422, detail="Quantity is only available for packing items.")
    if payload.assignee_id is not None:
        require_trip_member(db, trip.id, payload.assignee_id, missing_status=422, missing_detail="Choose an enrolled trip member.")
    for field, value in payload.model_dump().items():
        setattr(item, field, value)
    db.add(item)
    db.flush()
    result = ChecklistItemResponse.model_validate(item)
    db.commit()
    return result


@router.get("", response_model=list[ChecklistItemResponse])
def list_items(trip_id: int, kind: ChecklistKind, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(
        select(TripChecklistItem)
        .where(TripChecklistItem.trip_id == trip_id, TripChecklistItem.kind == kind)
        .order_by(TripChecklistItem.completed, TripChecklistItem.due_date.nulls_last(), TripChecklistItem.id)
    ).all()


@router.post("", response_model=ChecklistItemResponse, status_code=status.HTTP_201_CREATED)
def create_item(kind: ChecklistKind, payload: ChecklistItemInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    return _save_item(db, trip, TripChecklistItem(trip_id=trip.id, kind=kind), payload)


@router.put("/{item_id}", response_model=ChecklistItemResponse)
def update_item(
    kind: ChecklistKind,
    item_id: int,
    payload: ChecklistItemInput,
    trip: Trip = Depends(require_trip_plan_editor),
    db: Session = Depends(get_db),
):
    return _save_item(db, trip, _get_item(db, trip.id, item_id, kind), payload)


@router.patch("/{item_id}/completion", response_model=ChecklistItemResponse)
def set_completion(
    kind: ChecklistKind,
    item_id: int,
    payload: ChecklistCompletion,
    trip: Trip = Depends(require_open_trip_member),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    item = _get_item(db, trip.id, item_id, kind)
    if user.id not in (trip.host_id, item.assignee_id):
        raise HTTPException(status_code=403, detail="Only the assigned member or trip host can change this status.")
    item.completed = payload.completed
    result = ChecklistItemResponse.model_validate(item)
    db.commit()
    return result


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(kind: ChecklistKind, item_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    db.delete(_get_item(db, trip.id, item_id, kind))
    db.commit()
