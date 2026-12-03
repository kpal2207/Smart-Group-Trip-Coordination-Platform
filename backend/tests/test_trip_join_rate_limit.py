"""Integration tests for rate limiting both trip-code join entry points."""

import pytest

from app.services import rate_limits, trip_join_rate_limit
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
    monkeypatch.setitem(rate_limits._local, "join", limiter)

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
    monkeypatch.setitem(rate_limits._local, "join", limiter)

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


# --- SlidingWindowRateLimiter unit tests -----------------------------------------------

def test_default_limiter_allows_five_attempts_per_minute():
    now = [500.0]
    limiter = SlidingWindowRateLimiter(clock=lambda: now[0])
    assert (limiter.max_attempts, limiter.window_seconds) == (5, 60)
    assert [limiter.consume("user") for _ in range(5)] == [None] * 5
    assert limiter.consume("user") == 60


@pytest.mark.parametrize("kwargs, message", [
    ({"max_attempts": 0}, "max_attempts must be at least 1"),
    ({"window_seconds": 0}, "window_seconds must be at least 1"),
])
def test_invalid_limiter_settings_are_refused(kwargs, message):
    with pytest.raises(ValueError) as caught:
        SlidingWindowRateLimiter(**kwargs)
    assert str(caught.value) == message


def test_one_second_window_and_one_attempt_are_the_smallest_valid_settings():
    limiter = SlidingWindowRateLimiter(max_attempts=1, window_seconds=1, clock=lambda: 0.0)
    assert (limiter.max_attempts, limiter.window_seconds) == (1, 1)


def test_retry_after_is_the_time_left_in_the_window():
    now = [1000.0]
    limiter = SlidingWindowRateLimiter(max_attempts=1, window_seconds=30, clock=lambda: now[0])
    assert limiter.consume("user") is None
    now[0] = 1010.0
    assert limiter.consume("user") == 20
    now[0] = 1029.5           # half a second left rounds up to one
    assert limiter.consume("user") == 1
    now[0] = 1030.0           # the first attempt has left the window
    assert limiter.consume("user") is None
