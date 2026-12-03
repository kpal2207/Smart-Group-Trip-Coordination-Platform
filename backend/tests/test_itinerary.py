"""Exercise the shared itinerary through the authenticated trip API."""

from datetime import datetime, timedelta, timezone

import pytest

from app.models.trip import Trip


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


def test_timed_activity_requires_local_start_and_preserves_route_details(client, auth_header, plan):
    _, path, start, _ = plan
    body = {"title": "Beach hike", "stop_date": start.isoformat(), "kind": "activity", "route_details": "Use the east trail"}
    assert client.post(path, headers=auth_header, json=body).status_code == 422
    response = client.post(path, headers=auth_header, json={**body, "local_time": "08:00"})
    assert response.status_code == 201
    assert response.json()["route_details"] == "Use the east trail"
    assert client.get(f"{path}/snapshot", headers=auth_header).json()["stops"] == [response.json()]


def test_stops_can_be_pinned_on_the_map_and_keep_pins_on_older_edits(client, auth_header, auth_header_second, plan):
    trip, path, start, _ = plan
    trip_path = f"/trips/{trip['id']}"
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200

    pinned = add_stop(client, path, auth_header, start, "Fort Aguada", latitude=15.4925, longitude=73.7737)
    assert (pinned["latitude"], pinned["longitude"]) == (15.4925, 73.7737)

    # Members cannot place pins; invalid coordinates are rejected.
    member_try = client.post(path, headers=auth_header_second, json={
        "title": "Sneaky", "stop_date": start.isoformat(), "latitude": 1, "longitude": 1,
    })
    assert member_try.status_code == 403
    for bad in ({"latitude": 91, "longitude": 0}, {"latitude": 15.5}, {"latitude": 0, "longitude": 0}):
        res = client.post(path, headers=auth_header, json={"title": "Bad pin", "stop_date": start.isoformat(), **bad})
        assert res.status_code == 422, bad

    # An edit that omits coordinates (older clients) keeps the pin.
    stop_path = f"{path}/{pinned['id']}"
    kept = client.put(stop_path, headers=auth_header, json={"title": "Aguada Fort", "stop_date": start.isoformat()}).json()
    assert (kept["latitude"], kept["longitude"]) == (15.4925, 73.7737)

    # Designated next stop: moving its pin moves the meeting point used for routing.
    assert client.put(f"{path}/next-stop/{pinned['id']}", headers=auth_header).status_code == 200
    moved = client.put(stop_path, headers=auth_header, json={
        "title": "Aguada Fort", "stop_date": start.isoformat(), "latitude": 15.5, "longitude": 73.77,
    }).json()
    assert (moved["latitude"], moved["longitude"]) == (15.5, 73.77)
    trip_data = client.get(trip_path, headers=auth_header_second).json()
    assert (trip_data["meeting_point_lat"], trip_data["meeting_point_lng"]) == (15.5, 73.77)

    # Clearing the pin of the next stop drops the designation instead of leaving an unroutable meeting point.
    cleared = client.put(stop_path, headers=auth_header, json={
        "title": "Aguada Fort", "stop_date": start.isoformat(), "latitude": None, "longitude": None,
    }).json()
    assert cleared["latitude"] is None
    assert client.get(f"{path}/next-stop", headers=auth_header_second).json() is None
    assert client.get(trip_path, headers=auth_header_second).json()["meeting_point_lat"] is None
