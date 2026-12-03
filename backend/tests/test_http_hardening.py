"""API-wide HTTP protections: security headers, caching, CORS and error shape."""

import logging
import os
import subprocess
import sys
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

from app.config import settings
from app.http_hardening import install_http_hardening

ORIGIN = settings.get_cors_origins()[0]


def test_every_response_carries_security_headers(client):
    response = client.get("/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert "strict-transport-security" not in response.headers  # development


def test_security_header_values_are_exact(client):
    response = client.get("/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["cross-origin-resource-policy"] == "same-site"
    assert response.headers["permissions-policy"] == "geolocation=(), camera=(), microphone=()"


def test_unexpected_errors_are_logged_with_their_reference(caplog):
    app = FastAPI()

    @app.get("/boom")
    def boom():
        raise RuntimeError("boom")

    install_http_hardening(app, production=False)
    with caplog.at_level(logging.ERROR, logger="app.errors"):
        response = TestClient(app, raise_server_exceptions=False).get("/boom")

    reference = response.json()["reference"]
    assert [record.getMessage() for record in caplog.records if record.name == "app.errors"] == [
        f"Unhandled error {reference} on GET /boom"
    ]
    assert "strict-transport-security" not in response.headers


def test_authenticated_responses_are_never_cached(client, auth_header):
    response = client.get("/trips/", headers=auth_header)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"


def test_cors_allows_only_configured_origins_without_credentials(client):
    allowed = client.options("/trips/", headers={
        "Origin": ORIGIN, "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
    })
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == ORIGIN
    assert "access-control-allow-credentials" not in allowed.headers
    denied = client.options("/trips/", headers={
        "Origin": "https://evil.example", "Access-Control-Request-Method": "GET",
    })
    assert "access-control-allow-origin" not in denied.headers


def test_unexpected_errors_return_generic_json_with_cors_headers():
    app = FastAPI()

    @app.get("/boom")
    def boom():
        raise RuntimeError("database password is hunter2")

    install_http_hardening(app, production=True)
    app.add_middleware(CORSMiddleware, allow_origins=[ORIGIN])
    response = TestClient(app, raise_server_exceptions=False).get("/boom", headers={"Origin": ORIGIN})
    assert response.status_code == 500
    assert response.json()["detail"] == "Something went wrong on our side. Please try again."
    assert len(response.json()["reference"]) == 12
    assert "hunter2" not in response.text
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["strict-transport-security"].startswith("max-age=")


def test_api_docs_are_disabled_in_production():
    script = "from app.main import app; print(app.docs_url, app.openapi_url)"
    env = {**os.environ, "ENVIRONMENT": "production"}
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True,
                            cwd=Path(__file__).resolve().parent.parent, timeout=60)
    assert result.returncode == 0, result.stderr[-500:]
    assert result.stdout.strip() == "None None"
