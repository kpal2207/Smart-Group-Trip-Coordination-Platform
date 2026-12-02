"""Tests for trip lists (tasks, packing) and collaboration (polls, notes, chat)."""

from datetime import date, timedelta

from app.models.user import User
from app.services.auth import hash_password


def _create_trip(client, auth_header, *, start=None, end=None):
    today = date.today()
    start_date = start or (today + timedelta(days=2))
    end_date = end or (today + timedelta(days=5))
    response = client.post(
        "/trips/",
        json={
            "title": "Lists & Collaboration Trip",
            "description": "Testing checklists, polls, notes, and chat",
            "destination": "Coorg",
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
        },
        headers=auth_header,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_user_and_header(client, db, *, name, email):
    user = User(name=name, email=email, password_hash=hash_password("Test1234!"))
    db.add(user)
    db.commit()
    db.refresh(user)
    login = client.post("/auth/login", json={"email": email, "password": "Test1234!"})
    assert login.status_code == 200, login.text
    return user, {"Authorization": f"Bearer {login.json()['access_token']}"}


def _join_trip(client, auth_header, trip_code):
    response = client.post("/trips/join", json={"trip_code": trip_code}, headers=auth_header)
    assert response.status_code == 200, response.text


def test_task_assignment_completion_and_access_control(client, db, auth_header, auth_header_second, second_user):
    trip = _create_trip(client, auth_header)
    path = f"/trips/{trip['id']}/lists/task"
    payload = {"title": "Check tyre pressure", "assignee_id": second_user.id, "due_date": date.today().isoformat()}

    # Outsider cannot read or write.
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 404

    # Host cannot assign to a user who is not in the trip.
    assert client.post(path, headers=auth_header, json=payload).status_code == 422

    # Second user and third user join the trip.
    _join_trip(client, auth_header_second, trip["trip_code"])
    third_user, auth_header_third = _create_user_and_header(client, db, name="Third User", email="third@example.com")
    _join_trip(client, auth_header_third, trip["trip_code"])

    # Non-host member cannot create tasks.
    assert client.post(path, headers=auth_header_second, json=payload).status_code == 403

    # Host creates a task assigned to second_user.
    created = client.post(path, headers=auth_header, json=payload)
    assert created.status_code == 201, created.text
    task = created.json()
    assert task["title"] == "Check tyre pressure"
    assert task["assignee_id"] == second_user.id
    assert task["completed"] is False

    # Non-host member cannot edit or delete tasks.
    assert client.put(f"{path}/{task['id']}", headers=auth_header_second, json=payload).status_code == 403
    assert client.delete(f"{path}/{task['id']}", headers=auth_header_second).status_code == 403

    # Unassigned member (third_user) cannot toggle completion; assigned member and host can.
    completion = f"{path}/{task['id']}/completion"
    assert client.patch(completion, headers=auth_header_third, json={"completed": True}).status_code == 403
    done = client.patch(completion, headers=auth_header_second, json={"completed": True})
    assert done.status_code == 200
    assert done.json()["completed"] is True
    undone = client.patch(completion, headers=auth_header, json={"completed": False})
    assert undone.status_code == 200
    assert undone.json()["completed"] is False

    # Cross-trip item access returns 404.
    other = _create_trip(client, auth_header)
    assert client.delete(f"/trips/{other['id']}/lists/task/{task['id']}", headers=auth_header).status_code == 404

    # Ended trip becomes read-only.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.get(path, headers=auth_header_second).status_code == 200
    assert client.patch(completion, headers=auth_header_second, json={"completed": True}).status_code == 409


def test_packing_items_validation_and_completion(client, auth_header, auth_header_second, second_user):
    trip = _create_trip(client, auth_header)
    packing = f"/trips/{trip['id']}/lists/packing"
    tasks = f"/trips/{trip['id']}/lists/task"
    _join_trip(client, auth_header_second, trip["trip_code"])

    # Quantity is rejected for tasks; packing requires quantity + assignee and rejects due_date.
    assert client.post(tasks, headers=auth_header, json={"title": "Invalid task", "quantity": 2}).status_code == 422
    assert client.post(packing, headers=auth_header, json={"title": "Water", "assignee_id": second_user.id}).status_code == 422
    assert client.post(
        packing,
        headers=auth_header,
        json={"title": "Water", "assignee_id": second_user.id, "quantity": 3, "due_date": date.today().isoformat()},
    ).status_code == 422

    created = client.post(
        packing,
        headers=auth_header,
        json={"title": "Water bottles", "assignee_id": second_user.id, "quantity": 3},
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["quantity"] == 3

    updated = client.put(
        f"{packing}/{item['id']}",
        headers=auth_header,
        json={"title": "Water bottles (1L)", "assignee_id": second_user.id, "quantity": 6},
    )
    assert updated.status_code == 200
    assert updated.json()["quantity"] == 6

    assert client.patch(f"{packing}/{item['id']}/completion", headers=auth_header_second, json={"completed": True}).status_code == 200
    assert client.delete(f"{packing}/{item['id']}", headers=auth_header).status_code == 204
    assert client.get(packing, headers=auth_header).json() == []


def test_poll_votes_replace_old_choice_and_close_blocks_members(client, auth_header, auth_header_second):
    trip = _create_trip(client, auth_header)
    path = f"/trips/{trip['id']}/collaboration/polls"
    poll_payload = {"question": "Lunch stop?", "options": ["Highway Cafe", "Lakeview Diner"]}

    # Outsider cannot view or create polls.
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header_second, json=poll_payload).status_code == 404

    _join_trip(client, auth_header_second, trip["trip_code"])

    # Non-host cannot open a poll; duplicate options are rejected.
    assert client.post(path, headers=auth_header_second, json=poll_payload).status_code == 403
    assert client.post(path, headers=auth_header, json={"question": "Dup?", "options": ["Same", "same"]}).status_code == 422

    created = client.post(path, headers=auth_header, json=poll_payload)
    assert created.status_code == 201, created.text
    poll_path = f"{path}/{created.json()['id']}"

    # Invalid option index fails with 422.
    assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": 2}).status_code == 422

    # Member votes and updates vote; count reflects only latest choice.
    for index in (0, 1, 1):
        assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": index}).status_code == 204

    poll = client.get(path, headers=auth_header_second).json()[0]
    assert poll["vote_counts"] == [0, 1]
    assert poll["my_vote"] == 1
    assert client.get(path, headers=auth_header).json()[0]["my_vote"] is None

    # Only host can close poll; voting after close returns 409.
    assert client.put(f"{poll_path}/close", headers=auth_header_second).status_code == 403
    assert client.put(f"{poll_path}/close", headers=auth_header).status_code == 204
    assert client.put(f"{poll_path}/vote", headers=auth_header_second, json={"option_index": 0}).status_code == 409

    events = client.get("/notifications", headers=auth_header_second).json()
    assert {"trip_poll_opened", "trip_poll_closed"}.issubset({item["notification_type"] for item in events})


def test_shared_notes_and_links_are_trip_scoped(client, db, auth_header, auth_header_second):
    trip = _create_trip(client, auth_header)
    path = f"/trips/{trip['id']}/collaboration/notes"
    note = {"title": "Parking info", "body": "Meet near the gate", "url": "https://example.org/parking"}

    # Outsider cannot read or write.
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header_second, json=note).status_code == 404

    _join_trip(client, auth_header_second, trip["trip_code"])
    _, auth_header_third = _create_user_and_header(client, db, name="Third User", email="third-notes@example.com")
    _join_trip(client, auth_header_third, trip["trip_code"])

    # Note requires body or URL, and rejects credentialed URLs.
    assert client.post(path, headers=auth_header_second, json={"title": "Empty"}).status_code == 422
    assert client.post(
        path,
        headers=auth_header_second,
        json={"title": "Creds", "url": "https://user:pass@example.org/"},
    ).status_code == 422

    created = client.post(path, headers=auth_header_second, json=note)
    assert created.status_code == 201, created.text
    entry = created.json()

    # Non-author member cannot delete; cross-trip delete is 404; host/author can delete.
    assert client.delete(f"{path}/{entry['id']}", headers=auth_header_third).status_code == 403
    foreign_trip = _create_trip(client, auth_header)
    assert client.delete(f"/trips/{foreign_trip['id']}/collaboration/notes/{entry['id']}", headers=auth_header).status_code == 404
    assert client.delete(f"{path}/{entry['id']}", headers=auth_header).status_code == 204

    # Ended trip blocks new notes.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(path, headers=auth_header_second, json=note).status_code == 409


def test_trip_chat_history_and_start_notification(client, auth_header, auth_header_second):
    trip = _create_trip(client, auth_header)
    path = f"/trips/{trip['id']}/collaboration/chat"

    # Outsider cannot read or send messages.
    assert client.get(path, headers=auth_header_second).status_code == 404
    assert client.post(path, headers=auth_header_second, json={"body": "Hi"}).status_code == 404

    _join_trip(client, auth_header_second, trip["trip_code"])

    first = client.post(path, headers=auth_header, json={"body": "First message"})
    assert first.status_code == 201, first.text
    second = client.post(path, headers=auth_header_second, json={"body": "Second message"})
    assert second.status_code == 201, second.text

    # Only the first message triggers trip_chat_started.
    events = client.get("/notifications", headers=auth_header_second).json()
    assert sum(item["notification_type"] == "trip_chat_started" for item in events) == 1

    # Pagination via before_id returns earlier messages.
    all_msgs = client.get(path, headers=auth_header_second).json()
    assert [m["body"] for m in all_msgs] == ["Second message", "First message"]
    older = client.get(f"{path}?before_id={all_msgs[0]['id']}", headers=auth_header_second).json()
    assert [m["body"] for m in older] == ["First message"]

    # Ended trip blocks new chat messages.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(path, headers=auth_header_second, json={"body": "Late"}).status_code == 409
