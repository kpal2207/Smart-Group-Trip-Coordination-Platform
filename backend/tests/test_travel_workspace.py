from datetime import date

from app.models.itinerary import ItineraryStop
from tests.test_trip import _create_trip


def test_place_records_are_private_and_editable(client, auth_header, auth_header_second):
    url = "/travel/records"
    place = {"kind": "place", "name": "Lake", "collection": "Weekend", "latitude": 23, "longitude": 72}
    invalid = {**place, "longitude": None}
    assert client.post(url, headers=auth_header, json=invalid).status_code == 422
    response = client.post(url, headers=auth_header, json=place)
    assert response.status_code == 201, response.text
    record_url = f"{url}/{response.json()['id']}"
    assert client.get(url, headers=auth_header_second).json() == []
    assert client.put(record_url, headers=auth_header_second, json=place).status_code == 404
    assert client.delete(record_url, headers=auth_header_second).status_code == 404
    patched = client.put(record_url, headers=auth_header, json={**place, "status": "visited"})
    assert patched.json()["data"]["status"] == "visited"
    assert client.delete(record_url, headers=auth_header).status_code == 204
    assert client.get(url, headers=auth_header).json() == []


def test_atlas_and_linked_journeys_respect_trip_membership(client, db, auth_header, auth_header_second):
    trip = _create_trip(client, auth_header).json()
    db.add(ItineraryStop(trip_id=trip["id"], title="Meeting stop", stop_date=date.fromisoformat(trip["start_date"]),
                         position=1, latitude=22.3, longitude=73.1))
    db.commit()
    assert client.get("/travel/atlas", headers=auth_header_second).json() == []
    atlas = client.get("/travel/atlas", headers=auth_header).json()
    assert [(stop["trip_id"], stop["title"]) for stop in atlas] == [(trip["id"], "Meeting stop")]
    story = {"kind": "journey", "title": "Road journal", "trip_ids": [trip["id"]],
             "entries": [{"date": trip["start_date"], "title": "First stop", "story": "On the road"}]}
    assert client.post("/travel/records", json=story, headers=auth_header_second).status_code == 404
    response = client.post("/travel/records", json=story, headers=auth_header)
    assert response.status_code == 201, response.text
    assert response.json()["data"]["entries"] == story["entries"]


def test_vacay_validates_half_days_and_yearly_allowances(client, auth_header):
    url = "/travel/records"
    half_day = {"kind": "leave", "name": "Afternoon off", "category": "half_day",
                "start_date": "2030-01-01", "end_date": "2030-01-02"}
    assert client.post(url, headers=auth_header, json=half_day).status_code == 422
    assert client.post(url, headers=auth_header, json={**half_day, "end_date": "2030-01-01"}).status_code == 201
    allowance = {"kind": "allowance", "year": 2030, "days": 25.5}
    assert client.post(url, headers=auth_header, json=allowance).status_code == 201
    assert client.post(url, headers=auth_header, json=allowance).status_code == 409
