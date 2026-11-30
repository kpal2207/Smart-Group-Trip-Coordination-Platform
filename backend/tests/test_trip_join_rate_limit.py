"""Integration tests for rate limiting both trip-code join entry points."""

import pytest

from app.services import trip_join_rate_limit
from app.services.trip_join_rate_limit import SlidingWindowRateLimiter


@pytest.fixture(autouse=True)
def reset_limiter_after_test():
    trip_join_rate_limit.reset_trip_join_rate_limit()
    yield
    trip_join_rate_limit.reset_trip_join_rate_limit()


def test_post_and_share_link_attempts_share_one_limit(client, auth_header, monkeypatch):
    now = [1000.0]
    limiter = SlidingWindowRateLimiter(
        max_attempts=2,
        window_seconds=30,
        clock=lambda: now[0],
    )
    monkeypatch.setattr(trip_join_rate_limit, "_join_attempt_limiter", limiter)

    # Invalid codes still count: this prevents repeated code guessing.
    first = client.post(
        "/trips/join",
        json={"trip_code": "MISS0001"},
        headers=auth_header,
    )
    second = client.get("/trips/join/MISS0002", headers=auth_header)
    assert first.status_code == 404
    assert second.status_code == 404

    blocked = client.post(
        "/trips/join",
        json={"trip_code": "MISS0003"},
        headers=auth_header,
    )
    assert blocked.status_code == 429
    assert blocked.json()["detail"].startswith("Too many trip join attempts")
    assert blocked.headers["Retry-After"] == "30"

    # The request becomes eligible again after the rolling window expires.
    now[0] += 30
    recovered = client.get("/trips/join/MISS0004", headers=auth_header)
    assert recovered.status_code == 404


def test_join_attempt_limit_is_scoped_to_authenticated_user(
    client, auth_header, auth_header_second, monkeypatch
):
    limiter = SlidingWindowRateLimiter(max_attempts=1, window_seconds=60)
    monkeypatch.setattr(trip_join_rate_limit, "_join_attempt_limiter", limiter)

    first_user_first_attempt = client.post(
        "/trips/join", json={"trip_code": "MISS1001"}, headers=auth_header
    )
    second_user_first_attempt = client.post(
        "/trips/join", json={"trip_code": "MISS1002"}, headers=auth_header_second
    )
    first_user_second_attempt = client.post(
        "/trips/join", json={"trip_code": "MISS1003"}, headers=auth_header
    )

    assert first_user_first_attempt.status_code == 404
    assert second_user_first_attempt.status_code == 404
    assert first_user_second_attempt.status_code == 429
