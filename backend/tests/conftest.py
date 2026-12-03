"""
Test fixtures for the Auth module.

Uses an in-memory SQLite database so tests run fast without
needing a real PostgreSQL instance.
"""

import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

# Keep tests independent of developer credentials and a local .env file.
os.environ.update(
    {
        "DATABASE_DIALECT": "sqlite",
        "DATABASE_USER": "",
        "DATABASE_PASSWORD": "",
        "DATABASE_HOST": "",
        "DATABASE_PORT": "0",
        "DATABASE_NAME": ":memory:",
        "SECRET_KEY": "test-only-secret-key-0123456789abcdef",
        "ALGORITHM": "HS256",
        "ACCESS_TOKEN_EXPIRE_MINUTES": "30",
        "FRONTEND_URL": "http://localhost:5173",
        # Empty so tests never fetch a real Supabase JWKS; Supabase-path tests
        # opt in explicitly via monkeypatch.
        "SUPABASE_URL": "",
        "OSRM_BASE_URL": "https://router.project-osrm.org",
        "OVERPASS_API_URL": "https://overpass-api.de/api/interpreter",
        "GEOCODER_BASE_URL": "https://nominatim.openstreetmap.org",
        "ENVIRONMENT": "development",
        "CORS_ORIGINS": "",
        "SERVE_STATIC_FRONTEND": "false",
        "FRONTEND_DIST_DIR": "",
        # Trip files use the original database storage unless a test opts into
        # a fake Supabase Storage backend; tests never contact real Storage.
        "TRIP_FILE_STORAGE": "database",
        "SUPABASE_SERVICE_ROLE_KEY": "",
        "SUPABASE_STORAGE_BUCKET": "trip-files",
    }
)
# Environment variables take precedence over backend/.env in pydantic-settings,
# so every Settings field above is pinned. test_auth checks none is missing.

from app.database import Base, get_db
from app.models.user import User  # noqa: F401
from app.models.trip import Trip, TripMember  # noqa: F401
import app.models  # noqa: F401 — registers all models including expenses for Base.metadata
from app.services.auth import create_access_token, hash_password
from app.services.trip_join_rate_limit import reset_trip_join_rate_limit
from app.services.rate_limits import reset_rate_limits

# ---------------------------------------------------------------------------
# Test database — SQLite in-memory (fast, no external deps)
# ---------------------------------------------------------------------------
SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},  # required for SQLite
    poolclass=StaticPool,                        # reuse the same connection
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def setup_database():
    """
    Create all tables before each test and drop them after.
    This ensures every test starts with a clean database.
    """
    reset_trip_join_rate_limit()
    reset_rate_limits()
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)
    reset_trip_join_rate_limit()
    reset_rate_limits()


@pytest.fixture
def db(setup_database):
    """Provide a database session for a single test, rolled back afterward."""
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client(db):
    """
    Provide a FastAPI TestClient with the database dependency overridden
    to use our in-memory SQLite database.
    """
    # Import here to avoid triggering the lifespan DB creation
    from app.main import app

    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def test_user(db):
    """Create and return a test user in the database."""
    user = User(
        name="Test User",
        email="test@example.com",
        password_hash=hash_password("Test1234!"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def bearer_header_for(user) -> dict:
    """Return an Authorization header with a server-signed token for *user*."""
    return {"Authorization": f"Bearer {create_access_token({'sub': user.email})}"}


@pytest.fixture
def auth_header(client, test_user):
    """Authorization header for the test user, for protected endpoints."""
    return bearer_header_for(test_user)


@pytest.fixture
def second_user(db):
    """Create and return a second test user in the database."""
    user = User(
        name="Second User",
        email="second@example.com",
        password_hash=hash_password("Test1234!"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def auth_header_second(client, second_user):
    """Authorization header for the second user."""
    return bearer_header_for(second_user)
