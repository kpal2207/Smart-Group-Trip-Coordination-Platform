"""Exercise the shared itinerary through the authenticated trip API."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.models.trip import Trip
from app.models.expense import Expense


def create_trip(client, headers, start, end):
    response = client.post("/trips/", headers=headers, json={
        "title": "Weekend convoy", "destination": "Goa",
        "start_date": start.isoformat(), "end_date": end.isoformat(),
    })
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def plan(client, auth_header):
    start = datetime.now(timezone.utc).date()
    end = start + timedelta(days=2)
    trip = create_trip(client, auth_header, start, end)
    return trip, f"/trips/{trip['id']}/itinerary", start, end


def add_stop(client, path, headers, day, title, **fields):
    response = client.post(path, headers=headers, json={"title": title, "stop_date": day.isoformat(), **fields})
    assert response.status_code == 201, response.text
    return response.json()


def test_host_crud_and_persisted_order_are_scoped_to_the_day(client, auth_header, plan):
    _, path, start, end = plan
    assert client.get(path, headers=auth_header).json() == []
    first = add_stop(client, path, auth_header, start, "Breakfast")
    second = add_stop(client, path, auth_header, start, "Fuel stop")
    third = add_stop(client, path, auth_header, end, "Beach")
    assert [first["position"], second["position"], third["position"]] == [0, 1, 0]

    response = client.put(f"{path}/days/{start}/order", headers=auth_header, json={
        "stop_ids": [second["id"], first["id"]],
    })
    assert response.status_code == 204
    rows = client.get(path, headers=auth_header).json()
    assert [(row["id"], row["position"]) for row in rows] == [(second["id"], 0), (first["id"], 1), (third["id"], 0)]

    response = client.put(f"{path}/{first['id']}", headers=auth_header, json={
        "title": " Coffee ", "stop_date": end.isoformat(), "local_time": "08:15",
        "location": " Near the bridge ", "notes": " Bring cash. ",
    })
    assert response.status_code == 200, response.text
    assert response.json() == {
        "id": first["id"], "position": 1, "title": "Coffee", "stop_date": end.isoformat(),
        "local_time": "08:15:00", "location": "Near the bridge", "notes": "Bring cash.",
        "saved_place_id": None, "latitude": None, "longitude": None, "kind": "stop", "route_details": None,
    }
    response = client.put(f"{path}/{third['id']}", headers=auth_header, json={
        "title": "Walk", "stop_date": end.isoformat(), "location": " ",
    })
    assert response.json()["position"] == 0
    assert response.json()["location"] is None
    assert client.delete(f"{path}/{second['id']}", headers=auth_header).status_code == 204
    assert [row["title"] for row in client.get(path, headers=auth_header).json()] == ["Walk", "Coffee"]


def test_only_members_can_read_and_only_the_host_can_write(client, auth_header, auth_header_second, plan):
    trip, path, start, _ = plan
    stop = add_stop(client, path, auth_header, start, "Breakfast")
    assert client.get(path).status_code == 401
    assert client.get(path, headers=auth_header_second).status_code == 404
    payload = {"title": "Another stop", "stop_date": start.isoformat()}
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 404

    response = client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]})
    assert response.status_code in {200, 201}, response.text
    assert client.get(path, headers=auth_header_second).json() == [stop]
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 403
    assert client.put(f"{path}/{stop['id']}", headers=auth_header_second, json=payload).status_code == 403
    assert client.delete(f"{path}/{stop['id']}", headers=auth_header_second).status_code == 403
    assert client.put(f"{path}/days/{start}/order", headers=auth_header_second, json={"stop_ids": [stop["id"]]}).status_code == 403


def test_foreign_stop_ids_and_invalid_day_orders_are_rejected(client, auth_header, plan):
    _, path, start, end = plan
    first = add_stop(client, path, auth_header, start, "Breakfast")
    second = add_stop(client, path, auth_header, start, "Lunch")
    other_day = add_stop(client, path, auth_header, end, "Dinner")
    other_trip = create_trip(client, auth_header, start, end)
    other_path = f"/trips/{other_trip['id']}/itinerary"
    foreign = add_stop(client, other_path, auth_header, start, "Hotel")

    assert client.put(f"{path}/{foreign['id']}", headers=auth_header, json={
        "title": "Edited", "stop_date": start.isoformat(),
    }).status_code == 404
    assert client.delete(f"{path}/{foreign['id']}", headers=auth_header).status_code == 404
    for ids in ([first["id"]], [first["id"], first["id"]], [first["id"], foreign["id"]], [first["id"], other_day["id"]]):
        assert client.put(f"{path}/days/{start}/order", headers=auth_header, json={"stop_ids": ids}).status_code == 409
    assert client.get(path, headers=auth_header).json() == [first, second, other_day]
    assert client.get(other_path, headers=auth_header).json() == [foreign]


def test_invalid_dates_and_fields_do_not_change_the_plan(client, auth_header, plan):
    _, path, start, end = plan
    stop = add_stop(client, path, auth_header, start, "Breakfast")
    for day in (start - timedelta(days=1), end + timedelta(days=1)):
        payload = {"title": "Another stop", "stop_date": day.isoformat()}
        assert client.post(path, headers=auth_header, json=payload).status_code == 422
        assert client.put(f"{path}/{stop['id']}", headers=auth_header, json=payload).status_code == 422
        assert client.put(f"{path}/days/{day}/order", headers=auth_header, json={"stop_ids": []}).status_code == 422
    assert client.post(path, headers=auth_header, json={"title": "  ", "stop_date": start.isoformat()}).status_code == 422
    assert client.post(path, headers=auth_header, json={
        "title": "Timed", "stop_date": start.isoformat(), "local_time": "08:15+05:30",
    }).status_code == 422
    assert client.get(path, headers=auth_header).json() == [stop]


@pytest.mark.parametrize("end_reason", ["host", "scheduled"])
def test_ended_plans_remain_readable_but_reject_all_writes(client, db, auth_header, plan, end_reason):
    trip, path, start, _ = plan
    stop = add_stop(client, path, auth_header, start, "Breakfast")
    if end_reason == "host":
        assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    else:
        db.get(Trip, trip["id"]).end_date = start - timedelta(days=1)
        db.commit()

    payload = {"title": "Another stop", "stop_date": start.isoformat()}
    assert client.post(path, headers=auth_header, json=payload).status_code == 409
    assert client.put(f"{path}/{stop['id']}", headers=auth_header, json=payload).status_code == 409
    assert client.delete(f"{path}/{stop['id']}", headers=auth_header).status_code == 409
    assert client.put(f"{path}/days/{start}/order", headers=auth_header, json={"stop_ids": [stop["id"]]}).status_code == 409
    assert client.get(path, headers=auth_header).json() == [stop]


def test_saved_place_can_be_scheduled_twice_and_removed_without_deleting_stops(client, auth_header, plan):
    _, path, start, end = plan
    places = f"{path}/places"
    payload = {"name": "Riverside charging", "location": "Panaji", "category": "ev", "latitude": 15.49, "longitude": 73.83}
    response = client.post(places, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    place = response.json()
    assert client.get(places, headers=auth_header).json() == [place]
    assert client.get(path, headers=auth_header).json() == []

    for day in (start, end):
        response = client.post(f"{places}/{place['id']}/schedule", headers=auth_header, json={"stop_date": day.isoformat()})
        assert response.status_code == 201, response.text
        assert response.json()["saved_place_id"] == place["id"]
    stops = client.get(path, headers=auth_header).json()
    assert stops[0]["id"] != stops[1]["id"]
    assert [stop["stop_date"] for stop in stops] == [start.isoformat(), end.isoformat()]

    assert client.delete(f"{places}/{place['id']}", headers=auth_header).status_code == 204
    assert client.get(places, headers=auth_header).json() == []
    assert client.get(path, headers=auth_header).json() == [{**stop, "saved_place_id": None} for stop in stops]
    assert (stops[0]["location"], stops[0]["latitude"], stops[0]["longitude"]) == ("Panaji", 15.49, 73.83)


def test_saved_place_access_timing_and_scope(client, auth_header, auth_header_second, plan):
    trip, path, start, end = plan
    places = f"{path}/places"
    payload = {"name": "Unlocated stop", "category": "sight"}
    assert client.get(places, headers=auth_header_second).status_code == 404
    assert client.post(places, headers=auth_header_second, json=payload).status_code == 404
    assert client.post(places, headers=auth_header, json={**payload, "latitude": 15.49}).status_code == 422

    response = client.post(places, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    place = response.json()
    place_path = f"{places}/{place['id']}"
    assert client.post(f"{place_path}/schedule", headers=auth_header, json={
        "stop_date": (end + timedelta(days=1)).isoformat(),
    }).status_code == 422
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.get(places, headers=auth_header_second).json() == [place]
    assert client.post(places, headers=auth_header_second, json=payload).status_code == 403
    assert client.post(f"{place_path}/schedule", headers=auth_header_second, json={"stop_date": start.isoformat()}).status_code == 403
    assert client.delete(place_path, headers=auth_header_second).status_code == 403

    foreign_trip = create_trip(client, auth_header, start, end)
    foreign_path = f"/trips/{foreign_trip['id']}/itinerary/places/{place['id']}"
    assert client.post(f"{foreign_path}/schedule", headers=auth_header, json={"stop_date": start.isoformat()}).status_code == 404
    assert client.delete(foreign_path, headers=auth_header).status_code == 404

    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(places, headers=auth_header, json=payload).status_code == 409
    assert client.post(f"{place_path}/schedule", headers=auth_header, json={"stop_date": start.isoformat()}).status_code == 409
    assert client.delete(place_path, headers=auth_header).status_code == 409
    assert client.get(places, headers=auth_header_second).json() == [place]

def test_next_stop_updates_meeting_point_and_tracks_edit_and_removal(client, auth_header, auth_header_second, plan, monkeypatch):
    trip, path, start, _ = plan
    trip_path = f"/trips/{trip['id']}"
    assert client.get(f"{path}/next-stop", headers=auth_header_second).status_code == 404
    assert client.get(f"{path}/next-stop", headers=auth_header).json() is None
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    place = client.post(f"{path}/places", headers=auth_header, json={
        "name": "Riverside café", "latitude": 15.49, "longitude": 73.83,
    }).json()
    stop = client.post(f"{path}/places/{place['id']}/schedule", headers=auth_header, json={"stop_date": start.isoformat()}).json()
    stop_path = f"{path}/{stop['id']}"
    designate_url = f"{path}/next-stop/{stop['id']}"
    assert client.put(designate_url, headers=auth_header_second).status_code == 403
    without_coords = add_stop(client, path, auth_header, start, "Unlocated stop")
    assert client.put(f"{path}/next-stop/{without_coords['id']}", headers=auth_header).status_code == 422
    assert client.put(designate_url, headers=auth_header).json() == stop
    assert client.get(f"{path}/next-stop", headers=auth_header_second).json() == stop
    snapshot = client.get(f"{path}/snapshot", headers=auth_header_second).json()
    assert snapshot["next_stop_id"] == stop["id"]
    assert snapshot["stops"] == [stop, without_coords]
    from app.routers import itinerary

    async def forecast(latitude, longitude, day):
        assert (latitude, longitude, day) == (15.49, 73.83, start)
        return {"low_c": 20, "high_c": 28, "rain_chance": 5}

    monkeypatch.setattr(itinerary, "_forecast", forecast)
    weather = client.get(f"{path}/next-stop/weather", headers=auth_header_second).json()
    assert (weather["status"], weather["stop_id"], weather["high_c"]) == ("available", stop["id"], 28)
    trip_data = client.get(trip_path, headers=auth_header_second).json()
    assert (trip_data["meeting_point_name"], trip_data["meeting_point_lat"], trip_data["meeting_point_lng"]) == (
        "Riverside café", 15.49, 73.83,
    )

    edited = client.put(stop_path, headers=auth_header, json={
        "title": "Late lunch", "stop_date": start.isoformat(), "local_time": "13:30",
    }).json()
    assert client.get(f"{path}/next-stop", headers=auth_header_second).json() == edited
    assert edited["local_time"] == "13:30:00"
    assert client.get(trip_path, headers=auth_header_second).json()["meeting_point_name"] == "Late lunch"

    assert client.patch(f"{trip_path}/meeting-point", headers=auth_header, json={
        "meeting_point_name": "Manual location", "meeting_point_lat": 15.5, "meeting_point_lng": 73.8,
    }).status_code == 200
    assert client.get(f"{path}/next-stop", headers=auth_header_second).json() is None
    assert client.get(f"{path}/next-stop/weather", headers=auth_header_second).json() == {"status": "no_stop"}
    assert client.put(designate_url, headers=auth_header).status_code == 200
    assert client.delete(stop_path, headers=auth_header).status_code == 204
    assert client.get(f"{path}/next-stop", headers=auth_header_second).json() is None
    assert client.get(trip_path, headers=auth_header_second).json()["meeting_point_name"] is None
    assert client.post(f"{trip_path}/end", headers=auth_header).status_code == 200
    assert client.put(f"{path}/next-stop/{without_coords['id']}", headers=auth_header).status_code == 409


def test_member_booking_access_and_stop_detachment(client, auth_header, auth_header_second, plan):
    trip, path, start, end = plan
    bookings = f"/trips/{trip['id']}/bookings"
    stop = add_stop(client, path, auth_header, start, "Check in")
    payload = {
        "title": "Harbor Hotel", "category": "lodging", "status": "confirmed", "start_date": start.isoformat(),
        "end_date": end.isoformat(), "local_time": "14:30", "confirmation": "HARBOR-1", "stop_id": stop["id"],
    }
    assert client.get(bookings, headers=auth_header_second).status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(bookings, headers=auth_header_second, json=payload).status_code == 403
    assert client.post(bookings, headers=auth_header, json={**payload, "start_date": end.isoformat()}).status_code == 422

    response = client.post(bookings, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    booking = response.json()
    assert client.get(bookings, headers=auth_header_second).json() == [booking]
    booking_url = f"{bookings}/{booking['id']}"
    updated_payload = {**payload, "status": "cancelled"}
    assert client.put(booking_url, headers=auth_header_second, json=updated_payload).status_code == 403
    assert client.put(booking_url, headers=auth_header, json=updated_payload).json()["status"] == "cancelled"
    assert client.put(f"{path}/{stop['id']}", headers=auth_header, json={
        "title": stop["title"], "stop_date": end.isoformat(),
    }).status_code == 200
    detached = client.get(bookings, headers=auth_header).json()[0]
    assert detached["stop_id"] is None
    assert detached["start_date"] == start.isoformat()

    other = create_trip(client, auth_header, start, end)
    assert client.delete(f"/trips/{other['id']}/bookings/{booking['id']}", headers=auth_header).status_code == 404
    assert client.delete(booking_url, headers=auth_header).status_code == 204
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(bookings, headers=auth_header, json=payload).status_code == 409


def test_transport_validates_local_times_and_trip_access(client, auth_header, auth_header_second, plan):
    trip, _, start, end = plan
    path = f"/trips/{trip['id']}/transports"
    payload = {
        "title": "Flight west", "category": "flight",
        "departure": f"{start}T12:00", "departure_zone": "Asia/Kolkata", "departure_place": "Goa",
        "arrival": f"{start}T08:00", "arrival_zone": "Europe/London", "arrival_place": "London",
    }
    response = client.post(path, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    record = response.json()
    assert record["departure"] == f"{start}T12:00:00"
    assert record["arrival_zone"] == "Europe/London"
    assert client.post(path, headers=auth_header, json={**payload, "arrival": f"{start}T05:00"}).status_code == 422
    assert client.post(path, headers=auth_header, json={**payload, "arrival_zone": "Unknown/Zone"}).status_code == 422
    invalid_day = (end + timedelta(days=1)).isoformat()
    assert client.post(path, headers=auth_header, json={**payload, "arrival": f"{invalid_day}T08:00"}).status_code == 422
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.get(path, headers=auth_header_second).json() == [record]
    record_path = f"{path}/{record['id']}"
    assert client.put(record_path, headers=auth_header_second, json=payload).status_code == 403
    assert client.put(record_path, headers=auth_header, json={**payload, "title": "Morning service"}).json()["title"] == "Morning service"
    other = create_trip(client, auth_header, start, end)
    assert client.delete(f"/trips/{other['id']}/transports/{record['id']}", headers=auth_header).status_code == 404
    assert client.delete(record_path, headers=auth_header).status_code == 204
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(path, headers=auth_header, json=payload).status_code == 409


def test_trip_files_are_private_and_keep_contents_after_booking_removal(client, auth_header, auth_header_second, plan):
    trip, _, start, end = plan
    bookings = f"/trips/{trip['id']}/bookings"
    files = f"/trips/{trip['id']}/files"
    booking = client.post(bookings, headers=auth_header, json={
        "title": "Hotel", "category": "lodging", "start_date": start.isoformat(),
    }).json()
    booking_url = f"{bookings}/{booking['id']}"
    assert client.get(files, headers=auth_header_second).status_code == 404
    assert client.post(files, headers=auth_header_second, params={"filename": "stay.txt"}, content=b"Booking").status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    attachment = client.post(files, headers=auth_header_second, params={
        "filename": "stay.txt", "booking_id": booking["id"],
    }, content=b"Booking").json()
    assert client.get(files, headers=auth_header).json() == [attachment]
    url = f"{files}/{attachment['id']}"
    download = client.get(f"{url}/download", headers=auth_header)
    assert download.content == b"Booking"
    assert download.headers["content-disposition"].startswith("attachment;")
    assert download.headers["cache-control"] == "private, no-store"
    assert client.get(f"{url}/download").status_code == 401
    foreign_trip = create_trip(client, auth_header, start, end)
    foreign = f"/trips/{foreign_trip['id']}/files"
    assert client.get(f"{foreign}/{attachment['id']}/download", headers=auth_header).status_code == 404
    assert client.post(foreign, headers=auth_header, params={
        "filename": "stay.txt", "booking_id": booking["id"],
    }, content=b"Foreign booking").status_code == 404
    assert client.delete(booking_url, headers=auth_header).status_code == 204
    assert client.get(files, headers=auth_header).json()[0]["booking_id"] is None
    assert client.get(f"{url}/download", headers=auth_header_second).content == b"Booking"
    assert client.delete(url, headers=auth_header).status_code == 204


def test_trip_upload_limits_and_read_only_after_end(client, auth_header, plan, monkeypatch):
    from app.routers import trip_files

    trip, _, _, _ = plan
    files = f"/trips/{trip['id']}/files"
    monkeypatch.setattr(trip_files, "MAX_FILE_BYTES", 4)
    monkeypatch.setattr(trip_files, "MAX_FILES_PER_TRIP", 1)
    assert client.post(files, headers=auth_header, params={"filename": "stay.txt"}, content=b"12345").status_code == 413
    assert client.post(files, headers=auth_header, params={"filename": "stay.txt"}, content=b"").status_code == 422
    assert client.post(files, headers=auth_header, params={"filename": "stay.svg"}, content=b"1234").status_code == 422
    response = client.post(files, headers=auth_header, params={"filename": "stay.txt"}, content=b"1234")
    assert response.status_code == 201, response.text
    assert client.post(files, headers=auth_header, params={"filename": "next.txt"}, content=b"1234").status_code == 409
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    url = f"{files}/{response.json()['id']}"
    assert client.delete(url, headers=auth_header).status_code == 409
    assert client.get(f"{url}/download", headers=auth_header).content == b"1234"


def test_tasks_can_be_completed_by_the_assignee_or_host(client, auth_header, auth_header_second, second_user, plan):
    trip, _, start, end = plan
    path = f"/trips/{trip['id']}/lists/task"
    payload = {"title": "Check tyre pressure", "assignee_id": second_user.id, "due_date": start.isoformat()}
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header, json=payload).status_code == 422
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 403
    response = client.post(path, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    task = response.json()
    assert client.get(path, headers=auth_header_second).json() == [task]
    completion = f"{path}/{task['id']}/completion"
    assert client.patch(completion, headers=auth_header_second, json={"completed": True}).json()["completed"] is True
    unassigned = client.post(path, headers=auth_header, json={"title": "Bring a spare"}).json()
    assert client.patch(f"{path}/{unassigned['id']}/completion", headers=auth_header_second, json={"completed": True}).status_code == 403
    assert client.patch(completion, headers=auth_header, json={"completed": False}).json()["completed"] is False
    other = create_trip(client, auth_header, start, end)
    assert client.delete(f"/trips/{other['id']}/lists/task/{task['id']}", headers=auth_header).status_code == 404
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.patch(completion, headers=auth_header_second, json={"completed": True}).status_code == 409


def test_packing_requires_quantity_and_bringers_and_stays_separate_from_tasks(client, auth_header, auth_header_second, second_user, plan):
    trip, _, _, _ = plan
    packing = f"/trips/{trip['id']}/lists/packing"
    tasks = f"/trips/{trip['id']}/lists/task"
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    payload = {"title": "Water bottles", "assignee_id": second_user.id, "quantity": 3}
    assert client.post(packing, headers=auth_header, json={**payload, "quantity": 0}).status_code == 422
    assert client.post(packing, headers=auth_header, json={**payload, "assignee_id": None}).status_code == 422
    assert client.post(tasks, headers=auth_header, json=payload).status_code == 422
    response = client.post(packing, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    item = response.json()
    assert client.get(tasks, headers=auth_header).json() == []
    assert client.get(packing, headers=auth_header_second).json() == [item]
    assert client.patch(f"{packing}/{item['id']}/completion", headers=auth_header_second, json={"completed": True}).json()["completed"] is True
    assert client.delete(f"{tasks}/{item['id']}", headers=auth_header).status_code == 404


def test_poll_votes_replace_old_choice_and_close_blocks_members(client, auth_header, auth_header_second, plan):
    trip, _, _, _ = plan
    path = f"/trips/{trip['id']}/collaboration/polls"
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    payload = {"question": "Which route?", "options": ["Coast", "Inland"]}
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 403
    assert client.post(path, headers=auth_header, json={**payload, "options": ["Coast", "coast"]}).status_code == 422
    response = client.post(path, headers=auth_header, json=payload)
    assert response.status_code == 201, response.text
    poll_path = f"{path}/{response.json()['id']}"
    assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": 2}).status_code == 422
    for index in (0, 1, 1):
        assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": index}).status_code == 204
    poll = client.get(path, headers=auth_header_second).json()[0]
    assert poll["vote_counts"] == [0, 1]
    assert poll["my_vote"] == 1
    assert client.get(path, headers=auth_header).json()[0]["my_vote"] is None
    assert client.put(f"{poll_path}/close", headers=auth_header_second).status_code == 403
    assert client.put(f"{poll_path}/close", headers=auth_header).status_code == 204
    assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": 0}).status_code == 409
    events = client.get("/notifications", headers=auth_header_second).json()
    assert {"trip_poll_opened", "trip_poll_closed"}.issubset({item["notification_type"] for item in events})


def test_shared_notes_and_links_are_trip_scoped(client, auth_header, auth_header_second, plan):
    trip, _, start, end = plan
    path = f"/trips/{trip['id']}/collaboration/notes"
    note = {"title": "Parking info", "body": "Meet near the gate", "url": "https://example.org/parking"}
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header_second, json=note).status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(path, headers=auth_header, json={"title": "Empty"}).status_code == 422
    response = client.post(path, headers=auth_header_second, json=note)
    assert response.status_code == 201, response.text
    entry = response.json()
    assert client.get(path, headers=auth_header).json() == [entry]
    assert any(item["notification_type"] == "trip_note_shared" for item in client.get("/notifications", headers=auth_header).json())
    foreign_trip = create_trip(client, auth_header, start, end)
    assert client.delete(f"/trips/{foreign_trip['id']}/collaboration/notes/{entry['id']}", headers=auth_header).status_code == 404
    assert client.delete(f"{path}/{entry['id']}", headers=auth_header).status_code == 204
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(path, headers=auth_header_second, json=note).status_code == 409


def test_trip_chat_history_and_start_notification(client, auth_header, auth_header_second, plan):
    trip, _, _, _ = plan
    path = f"/trips/{trip['id']}/collaboration/chat"
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(path, headers=auth_header, json={"body": " "}).status_code == 422
    first = client.post(path, headers=auth_header, json={"body": "Meet at the gate"}).json()
    reply = client.post(path, headers=auth_header_second, json={"body": "On my way"}).json()
    assert client.get(path, headers=auth_header_second).json() == [reply, first]

    assert client.get(path, headers=auth_header_second, params={"before_id": reply["id"]}).json() == [first]
    events = client.get("/notifications", headers=auth_header_second).json()
    assert sum(item["notification_type"] == "trip_chat_started" for item in events) == 1
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(path, headers=auth_header_second, json={"body": "Late"}).status_code == 409
    assert client.get(path, headers=auth_header_second).json() == [reply, first]

def test_costs_group_categories_by_currency_and_keep_caps_separate(client, db, auth_header, auth_header_second, plan):
    trip, _, _, _ = plan
    path = f"/trips/{trip['id']}/costs"
    for title, amount, currency, category in (
        ("Lunch", "10.25", "USD", "Food & Dining"),
        ("Snack", "5.00", "usd", "Food & Dining"),
        ("Bus", "6.00", "USD", "Transport"),
        ("Dinner", "12.50", "EUR", "Food & Dining"),
    ):
        db.add(Expense(trip_id=trip["id"], payer_id=trip["host_id"], title=title,
                       amount=Decimal(amount), currency=currency, category=category))
    db.commit()
    assert client.get(path, headers=auth_header_second).status_code == 403
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.put(f"{path}/caps/USD", headers=auth_header_second, json={"amount": "23.00"}).status_code == 403
    assert client.put(f"{path}/caps/USD", headers=auth_header, json={"amount": "23.00"}).status_code == 204
    assert client.put(f"{path}/caps/USD", headers=auth_header, json={"amount": "-1"}).status_code == 422
    results = {row["currency"]: row for row in client.get(path, headers=auth_header_second).json()}
    assert Decimal(results["USD"]["recorded_total"]) == Decimal("21.25")
    assert [Decimal(row["amount"]) for row in results["USD"]["categories"]] == [Decimal("15.25"), Decimal("6.00")]
    assert Decimal(results["USD"]["spending_cap"]) == Decimal("23.00")
    assert Decimal(results["EUR"]["recorded_total"]) == Decimal("12.50")
    assert results["EUR"]["spending_cap"] is None
    assert client.delete(f"{path}/caps/USD", headers=auth_header).status_code == 204


def test_expense_csv_preserves_currency_and_protects_text_cells(client, db, auth_header, auth_header_second, plan):
    import csv
    from io import StringIO

    trip, _, _, _ = plan
    db.add(Expense(trip_id=trip["id"], payer_id=trip["host_id"], title="=Sample title", amount=Decimal("12.50"),
                   category="Food & Dining", currency="EUR"))
    db.commit()
    path = f"/trips/{trip['id']}/costs/expenses.csv"
    assert client.get(path, headers=auth_header_second).status_code == 403
    response = client.get(path, headers=auth_header)
    row, = csv.DictReader(StringIO(response.content.decode("utf-8-sig")))
    assert row["Title"] == "'=Sample title"
    assert (row["Currency"], row["Amount"]) == ("EUR", "12.50")
    assert response.headers["cache-control"] == "private, no-store"


def test_timed_activity_requires_local_start_and_preserves_route_details(client, auth_header, plan):
    _, path, start, _ = plan
    body = {"title": "Beach hike", "stop_date": start.isoformat(), "kind": "activity", "route_details": "Use the east trail"}
    assert client.post(path, headers=auth_header, json=body).status_code == 422
    response = client.post(path, headers=auth_header, json={**body, "local_time": "08:00"})
    assert response.status_code == 201
    assert response.json()["route_details"] == "Use the east trail"
    assert client.get(f"{path}/snapshot", headers=auth_header).json()["stops"] == [response.json()]


PNG_FIXTURE = b"\x89PNG\r\n\x1a\n" + b"fixture"  # real PNG signature; uploads are type-checked


def test_post_trip_journal_supports_host_photos_and_member_reads(client, auth_header, auth_header_second, plan):
    trip, _, start, end = plan
    prefix = f"/trips/{trip['id']}"
    path = f"{prefix}/journal"
    photo_params = {"filename": "trip.png", "journal_photo": True}
    payload = {"entry_date": start.isoformat(), "title": "Weekend recap", "notes": "Everyone arrived together."}
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header, json=payload).status_code == 409
    assert client.post(f"{prefix}/files", headers=auth_header, params=photo_params, content=PNG_FIXTURE).status_code == 409
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(f"{prefix}/end", headers=auth_header).status_code == 200
    assert client.post(f"{prefix}/files", headers=auth_header_second, params=photo_params, content=PNG_FIXTURE).status_code == 403
    photo = client.post(f"{prefix}/files", headers=auth_header, params=photo_params, content=PNG_FIXTURE)
    assert photo.status_code == 201, photo.text
    assert client.post(path, headers=auth_header, json={**payload, "photo_ids": [9999]}).status_code == 422
    response = client.post(path, headers=auth_header, json={**payload, "photo_ids": [photo.json()["id"]]})
    assert response.status_code == 201, response.text
    entry = response.json()
    assert client.get(path, headers=auth_header_second).json() == [entry]
    url = f"{path}/{entry['id']}"
    assert client.put(url, headers=auth_header_second, json=payload).status_code == 403
    assert client.put(url, headers=auth_header, json={**payload, "notes": "Updated recap"}).status_code == 200
    other = create_trip(client, auth_header, start, end)
    assert client.post(f"/trips/{other['id']}/end", headers=auth_header).status_code == 200
    assert client.post(f"/trips/{other['id']}/journal", headers=auth_header, json={
        **payload, "photo_ids": [photo.json()["id"]],
    }).status_code == 422
    assert client.delete(url, headers=auth_header).status_code == 204
