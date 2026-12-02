from unittest.mock import Mock

import pytest
from fastapi.security import HTTPAuthorizationCredentials

from app.dependencies import auth as auth_dependency
from app.models.user import User

def test_register_success(client, db):
    """Test successful user registration."""
    response = client.post(
        "/auth/register",
        json={
            "name": "New User",
            "email": "newuser@example.com",
            "password": "Password123!",
            "password_confirm": "Password123!"
        }
    )
    assert response.status_code == 201
    data = response.json()
    assert data["name"] == "New User"
    assert data["email"] == "newuser@example.com"
    assert "id" in data
    assert "message" in data
    assert "password_hash" not in data

def test_register_duplicate_email(client, test_user):
    """Test registration fails with duplicate email."""
    response = client.post(
        "/auth/register",
        json={
            "name": "Another User",
            "email": "test@example.com",
            "password": "Password123!",
            "password_confirm": "Password123!"
        }
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "Email is already registered"

def test_register_invalid_email(client):
    """Test registration fails with invalid email."""
    response = client.post(
        "/auth/register",
        json={
            "name": "User",
            "email": "not-an-email",
            "password": "Password123!",
            "password_confirm": "Password123!"
        }
    )
    assert response.status_code == 422

def test_register_delegates_password_format_to_supabase(client):
    """Test registration accepts password format as complexity is enforced by Supabase Auth."""
    response = client.post(
        "/auth/register",
        json={
            "name": "User",
            "email": "user_format@example.com",
            "password": "simplepassword",
            "password_confirm": "simplepassword"
        }
    )
    assert response.status_code == 201

def test_register_password_mismatch(client):
    """Test registration fails when passwords do not match."""
    response = client.post(
        "/auth/register",
        json={
            "name": "User",
            "email": "user@example.com",
            "password": "Password123!",
            "password_confirm": "Password123!_different"
        }
    )
    assert response.status_code == 422

def test_register_missing_fields(client):
    """Test registration fails when fields are missing."""
    response = client.post(
        "/auth/register",
        json={
            "name": "User"
            # Missing email, password, etc.
        }
    )
    assert response.status_code == 422

def test_login_success(client, test_user):
    """Test successful login."""
    response = client.post(
        "/auth/login",
        json={
            "email": "test@example.com",
            "password": "Test1234!"
        }
    )
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["user"]["email"] == "test@example.com"
    assert "password_hash" not in data["user"]

def test_login_wrong_password(client, test_user):
    """Test login fails with incorrect password."""
    response = client.post(
        "/auth/login",
        json={
            "email": "test@example.com",
            "password": "WrongPassword!"
        }
    )
    assert response.status_code == 401

def test_login_nonexistent_user(client):
    """Test login fails with non-existent user."""
    response = client.post(
        "/auth/login",
        json={
            "email": "doesnotexist@example.com",
            "password": "Password123!"
        }
    )
    assert response.status_code == 401

def test_login_missing_fields(client):
    """Test login fails with missing fields."""
    response = client.post(
        "/auth/login",
        json={"email": "test@example.com"}
    )
    assert response.status_code == 422

def test_get_me_authenticated(client, test_user):
    """Test accessing protected route with valid token."""
    # First login to get token
    login_response = client.post(
        "/auth/login",
        json={
            "email": "test@example.com",
            "password": "Test1234!"
        }
    )
    token = login_response.json()["access_token"]
    
    # Then use token to access /me
    response = client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "test@example.com"
    assert data["name"] == "Test User"
    
def test_get_me_no_password_in_response(client, test_user):
    """Security check: ensure password hash is not returned."""
    login_response = client.post(
        "/auth/login",
        json={
            "email": "test@example.com",
            "password": "Test1234!"
        }
    )
    token = login_response.json()["access_token"]
    
    response = client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert "password_hash" not in response.json()

def test_get_me_no_token(client):
    """Test accessing protected route without token fails."""
    response = client.get("/auth/me")
    assert response.status_code == 401

def test_get_me_invalid_token(client):
    """Test accessing protected route with invalid token fails."""
    response = client.get(
        "/auth/me",
        headers={"Authorization": "Bearer invalid_token"}
    )
    assert response.status_code == 401

def test_logout_authenticated(client, test_user):
    """Test logout endpoint returns success message for authenticated user."""
    login_response = client.post(
        "/auth/login",
        json={
            "email": "test@example.com",
            "password": "Test1234!"
        }
    )
    token = login_response.json()["access_token"]
    
    response = client.post(
        "/auth/logout",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 200
    assert response.json()["message"] == "Successfully logged out"

def test_logout_no_token(client):
    """Test logout fails without token."""
    response = client.post("/auth/logout")
    assert response.status_code == 401


def test_forged_unverified_token_rejected(client):
    """Security test: tokens signed with unknown secrets must be rejected."""
    from jose import jwt
    from datetime import datetime, timedelta, timezone

    fake_payload = {
        "sub": "victim@example.com",
        "email": "victim@example.com",
        "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())
    }
    fake_token = jwt.encode(fake_payload, "attacker-secret-key", algorithm="HS256")
    response = client.get("/auth/me", headers={"Authorization": f"Bearer {fake_token}"})
    assert response.status_code == 401


def test_token_missing_email_rejected(client):
    """Tokens with UUID sub and no email field must be rejected."""
    from app.services.auth import create_access_token

    # Token signed with correct key, but sub is UUID without @ and no email
    token = create_access_token(data={"sub": "12345678-1234-5678-1234-567812345678"})
    response = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_profile_metadata_does_not_supply_account_identity(client, monkeypatch):
    monkeypatch.setattr(
        auth_dependency,
        "decode_access_token",
        lambda _: {"sub": "external-user-id", "user_metadata": {"email": "profile@example.com"}},
    )

    response = client.get("/auth/me", headers={"Authorization": "Bearer mocked-session"})

    assert response.status_code == 401


def test_supabase_provisioning_recovers_after_concurrent_insert(db, test_user, monkeypatch):
    email = test_user.email
    existing_user_id = test_user.id
    query = db.query
    missed_lookup = Mock()
    missed_lookup.filter.return_value.first.return_value = None
    monkeypatch.setattr(db, "query", Mock(side_effect=[missed_lookup, query(User)]))
    monkeypatch.setattr(
        auth_dependency, "decode_access_token", lambda token: {"email": email}
    )

    user = auth_dependency.get_current_user(
        db, HTTPAuthorizationCredentials(scheme="Bearer", credentials="verified-token")
    )

    assert user.id == existing_user_id
    assert query(User).filter(User.email == email).count() == 1
