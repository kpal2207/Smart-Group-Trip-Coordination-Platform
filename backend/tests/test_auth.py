import base64
import json
import os
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.security import HTTPAuthorizationCredentials
from jose import jwk, jwt

from app.config import Settings, settings
from app.dependencies import auth as auth_dependency
from app.models.user import User
from app.services import auth as auth_service
from app.services.auth import create_access_token


# ---------------------------------------------------------------------------
# Helpers: a fake Supabase project with its own ES256 signing key
# ---------------------------------------------------------------------------

SUPABASE_KID = "test-supabase-kid"


def _ec_private_pem() -> bytes:
    key = ec.generate_private_key(ec.SECP256R1())
    return key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )


SUPABASE_PRIVATE_PEM = _ec_private_pem()
OTHER_PRIVATE_PEM = _ec_private_pem()


def _public_jwk(private_pem: bytes) -> dict:
    public = jwk.construct(private_pem, "ES256").public_key().to_dict()
    return {**public, "kid": SUPABASE_KID, "alg": "ES256", "use": "sig"}


SUPABASE_JWKS = {"keys": [_public_jwk(SUPABASE_PRIVATE_PEM)]}


def _exp(delta=timedelta(hours=1)) -> int:
    return int((datetime.now(timezone.utc) + delta).timestamp())


def _supabase_claims(**overrides) -> dict:
    claims = {
        "sub": "6f1c1f3e-2b7a-4c1e-9d55-0d3b7c9a1e10",
        "email": "supabase.user@example.com",
        "aud": "authenticated",
        "role": "authenticated",
        "exp": _exp(),
        "user_metadata": {"full_name": "Supabase User"},
    }
    claims.update(overrides)
    return {k: v for k, v in claims.items() if v is not None}


def _es256_token(claims: dict, private_pem: bytes = SUPABASE_PRIVATE_PEM) -> str:
    return jwt.encode(claims, private_pem, algorithm="ES256", headers={"kid": SUPABASE_KID})


def _b64(data: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()


@pytest.fixture
def supabase_jwks(monkeypatch):
    """Enable the Supabase verification path with a test JWKS (no network)."""
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://test-project.supabase.co")
    monkeypatch.setattr(auth_service, "_get_supabase_jwks", lambda url: SUPABASE_JWKS)


def _me(client, token: str):
    return client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})


# ---------------------------------------------------------------------------
# Test isolation and configuration
# ---------------------------------------------------------------------------

def test_every_setting_is_pinned_so_backend_env_file_is_ignored():
    """Env vars override backend/.env; conftest must pin every Settings field."""
    missing = [name for name in Settings.model_fields if name not in os.environ]
    assert missing == []
    assert settings.SUPABASE_URL == ""


def test_settings_reject_secret_key_shorter_than_32_characters(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "x" * 31)
    with pytest.raises(Exception) as exc:
        Settings(_env_file=None)
    assert any(error["loc"] == ("SECRET_KEY",) for error in exc.value.errors())


def test_settings_accept_secret_key_of_32_characters(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "x" * 32)
    assert Settings(_env_file=None).SECRET_KEY == "x" * 32


# ---------------------------------------------------------------------------
# Local password endpoints are gone (sign-up/sign-in is Supabase Auth only)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "path, body",
    [
        ("/auth/register", {
            "name": "Attacker",
            "email": "victim@example.com",
            "password": "Password123!",
            "password_confirm": "Password123!",
        }),
        ("/auth/login", {"email": "test@example.com", "password": "Test1234!"}),
    ],
)
def test_local_password_endpoints_are_removed(client, test_user, path, body):
    response = client.post(path, json=body)
    assert response.status_code == 404
    assert "access_token" not in response.text


def test_register_endpoint_cannot_pre_create_an_account(client, db):
    client.post(
        "/auth/register",
        json={
            "name": "Attacker",
            "email": "victim@example.com",
            "password": "Password123!",
            "password_confirm": "Password123!",
        },
    )
    assert db.query(User).filter(User.email == "victim@example.com").count() == 0


# ---------------------------------------------------------------------------
# /auth/me and /auth/logout with valid server-signed tokens
# ---------------------------------------------------------------------------

def test_get_me_authenticated(client, auth_header):
    response = client.get("/auth/me", headers=auth_header)
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "test@example.com"
    assert data["name"] == "Test User"


def test_get_me_no_password_in_response(client, auth_header):
    response = client.get("/auth/me", headers=auth_header)
    assert "password_hash" not in response.json()


def test_get_me_no_token(client):
    response = client.get("/auth/me")
    assert response.status_code == 401


def test_logout_authenticated(client, auth_header):
    response = client.post("/auth/logout", headers=auth_header)
    assert response.status_code == 200
    assert response.json()["message"] == "Successfully logged out"


def test_logout_no_token(client):
    response = client.post("/auth/logout")
    assert response.status_code == 401


# ---------------------------------------------------------------------------
# Invalid tokens always give 401, never 500 — with and without Supabase JWKS
# ---------------------------------------------------------------------------

MALFORMED_TOKENS = [
    "invalid_token",
    "a.b.c",
    "...",
    "not-base64!.not-base64!.sig",
    _b64({"alg": "HS256"}) + "." + _b64({"sub": "x@example.com"}),  # two segments
    _b64({"alg": "ES256", "kid": SUPABASE_KID}) + "." + _b64({"email": "x@example.com"}) + ".AAAA",
    "Zm9v" * 500,
]


@pytest.mark.parametrize("supabase_enabled", [False, True])
@pytest.mark.parametrize("token", MALFORMED_TOKENS)
def test_malformed_tokens_return_401(client, monkeypatch, supabase_enabled, token):
    if supabase_enabled:
        monkeypatch.setattr(settings, "SUPABASE_URL", "https://test-project.supabase.co")
        monkeypatch.setattr(auth_service, "_get_supabase_jwks", lambda url: SUPABASE_JWKS)
    assert _me(client, token).status_code == 401


@pytest.mark.parametrize("supabase_enabled", [False, True])
def test_forged_hs256_token_returns_401(client, monkeypatch, supabase_enabled):
    """Regression: with Supabase JWKS enabled this used to raise JWKError -> 500."""
    if supabase_enabled:
        monkeypatch.setattr(settings, "SUPABASE_URL", "https://test-project.supabase.co")
        monkeypatch.setattr(auth_service, "_get_supabase_jwks", lambda url: SUPABASE_JWKS)
    fake_token = jwt.encode(
        {"sub": "victim@example.com", "email": "victim@example.com", "exp": _exp()},
        "attacker-secret-key",
        algorithm="HS256",
    )
    assert _me(client, fake_token).status_code == 401


def test_hs256_token_signed_with_supabase_public_key_returns_401(client, supabase_jwks):
    """Algorithm confusion: HMAC 'signed' with the published public key."""
    public_key_material = json.dumps(SUPABASE_JWKS["keys"][0])
    token = jwt.encode(
        _supabase_claims(), public_key_material, algorithm="HS256", headers={"kid": SUPABASE_KID}
    )
    assert _me(client, token).status_code == 401


def test_unsigned_alg_none_token_returns_401(client, supabase_jwks):
    token = _b64({"alg": "none", "typ": "JWT"}) + "." + _b64(_supabase_claims()) + "."
    assert _me(client, token).status_code == 401


def test_local_token_without_expiry_returns_401(client, test_user):
    token = jwt.encode({"sub": test_user.email}, settings.SECRET_KEY, algorithm="HS256")
    assert _me(client, token).status_code == 401


def test_expired_local_token_returns_401(client, test_user):
    token = create_access_token({"sub": test_user.email}, expires_delta=timedelta(seconds=-10))
    assert _me(client, token).status_code == 401


def test_token_missing_email_rejected(client):
    token = create_access_token(data={"sub": "12345678-1234-5678-1234-567812345678"})
    assert _me(client, token).status_code == 401


def test_profile_metadata_does_not_supply_account_identity(client, monkeypatch):
    monkeypatch.setattr(
        auth_dependency,
        "decode_access_token",
        lambda _: {"sub": "external-user-id", "user_metadata": {"email": "profile@example.com"}},
    )

    response = client.get("/auth/me", headers={"Authorization": "Bearer mocked-session"})

    assert response.status_code == 401


@pytest.mark.parametrize(
    "claims",
    [
        {"email": 123},
        {"email": ["a@example.com"]},
        {"email": {"x": "a@example.com"}},
        {"sub": None, "email": None, "user_metadata": "a@example.com"},
        {"user_metadata": ["a@example.com"]},
        {"email": ("x" * 250) + "@example.com"},
    ],
)
def test_wrongly_typed_or_oversized_claims_return_401(client, claims):
    payload = {"sub": "12345678-1234-5678-1234-567812345678", **claims}
    payload = {k: v for k, v in payload.items() if v is not None}
    token = create_access_token(payload)
    assert _me(client, token).status_code == 401


def test_non_dict_metadata_is_ignored_when_email_is_valid(client, test_user):
    token = create_access_token({"sub": test_user.email, "user_metadata": "junk"})
    assert _me(client, token).status_code == 200


# ---------------------------------------------------------------------------
# Supabase ES256 tokens (email and Google sign-in)
# ---------------------------------------------------------------------------

def test_valid_supabase_es256_token_provisions_user(client, db, supabase_jwks):
    response = _me(client, _es256_token(_supabase_claims()))
    assert response.status_code == 200
    assert response.json()["email"] == "supabase.user@example.com"
    assert response.json()["name"] == "Supabase User"
    user = db.query(User).filter(User.email == "supabase.user@example.com").one()
    assert user.password_hash == "supabase_managed"


def test_valid_supabase_token_matches_existing_user_by_email(client, db, test_user, supabase_jwks):
    response = _me(client, _es256_token(_supabase_claims(email=test_user.email)))
    assert response.status_code == 200
    assert response.json()["id"] == test_user.id
    assert db.query(User).filter(User.email == test_user.email).count() == 1


def test_user_editable_metadata_email_never_supplies_identity(client, db, test_user, supabase_jwks):
    """user_metadata is writable by the user, so it must not select an account."""
    claims = _supabase_claims(email=None, user_metadata={"email": test_user.email, "name": "Meta"})
    assert _me(client, _es256_token(claims)).status_code == 401
    local = create_access_token({"sub": "uuid-not-email", "user_metadata": {"email": test_user.email}})
    assert _me(client, local).status_code == 401


def test_supabase_long_display_name_is_truncated_to_column_size(client, supabase_jwks):
    claims = _supabase_claims(user_metadata={"full_name": "N" * 300})
    response = _me(client, _es256_token(claims))
    assert response.status_code == 200
    assert response.json()["name"] == "N" * 100


def test_supabase_non_string_name_falls_back_to_email_prefix(client, supabase_jwks):
    claims = _supabase_claims(user_metadata={"name": 42})
    response = _me(client, _es256_token(claims))
    assert response.status_code == 200
    assert response.json()["name"] == "supabase.user"


def test_es256_token_signed_by_unknown_key_returns_401(client, db, supabase_jwks):
    token = _es256_token(_supabase_claims(), private_pem=OTHER_PRIVATE_PEM)
    assert _me(client, token).status_code == 401
    assert db.query(User).count() == 0


def test_expired_supabase_token_returns_401(client, supabase_jwks):
    token = _es256_token(_supabase_claims(exp=_exp(timedelta(seconds=-10))))
    assert _me(client, token).status_code == 401


def test_supabase_token_without_expiry_returns_401(client, supabase_jwks):
    claims = _supabase_claims()
    claims.pop("exp")
    assert _me(client, _es256_token(claims)).status_code == 401


def test_supabase_token_rejected_when_jwks_unavailable(client, monkeypatch):
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://test-project.supabase.co")
    monkeypatch.setattr(auth_service, "_get_supabase_jwks", lambda url: None)
    assert _me(client, _es256_token(_supabase_claims())).status_code == 401


def test_supabase_tokens_rejected_when_supabase_not_configured(client):
    assert settings.SUPABASE_URL == ""
    assert _me(client, _es256_token(_supabase_claims())).status_code == 401


def test_supabase_path_only_allows_es256():
    assert auth_service.SUPABASE_JWT_ALGORITHMS == ["ES256"]


# ---------------------------------------------------------------------------
# Provisioning race
# ---------------------------------------------------------------------------

def test_supabase_provisioning_recovers_after_concurrent_insert(db, test_user, monkeypatch):
    """Another request created the account between our lookup and our insert."""
    email = test_user.email
    existing_user_id = test_user.id
    real_lookup = auth_dependency._find_user_by_email
    lookups = iter([None])
    monkeypatch.setattr(
        auth_dependency, "_find_user_by_email", lambda session, value: next(lookups, real_lookup(session, value))
    )
    monkeypatch.setattr(auth_dependency, "decode_access_token", lambda token: {"email": email})

    user = auth_dependency.get_current_user(
        db, HTTPAuthorizationCredentials(scheme="Bearer", credentials="verified-token")
    )

    assert user.id == existing_user_id
    assert db.query(User).filter(User.email == email).count() == 1


# ---------------------------------------------------------------------------
# Account binding to the Supabase user id (`sub`)
# ---------------------------------------------------------------------------

OTHER_SUBJECT = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"


def test_first_supabase_sign_in_binds_the_existing_account(client, db, test_user, supabase_jwks):
    claims = _supabase_claims(email=test_user.email)
    assert _me(client, _es256_token(claims)).json()["id"] == test_user.id
    db.refresh(test_user)
    assert test_user.auth_subject == claims["sub"]


def test_another_supabase_user_with_the_same_email_is_refused(client, db, test_user, supabase_jwks):
    """Regression: accounts were matched by email alone, so a second Supabase
    registration of the same address (possible if email confirmation is off)
    took over the account."""
    assert _me(client, _es256_token(_supabase_claims(email=test_user.email))).status_code == 200
    takeover = _me(client, _es256_token(_supabase_claims(email=test_user.email, sub=OTHER_SUBJECT)))
    assert takeover.status_code == 403
    assert "different sign-in account" in takeover.json()["detail"]
    assert db.query(User).count() == 1


def test_bound_account_follows_its_supabase_user_after_an_email_change(client, db, test_user, supabase_jwks):
    claims = _supabase_claims(email=test_user.email)
    assert _me(client, _es256_token(claims)).status_code == 200
    changed = _me(client, _es256_token({**claims, "email": "renamed@example.com"}))
    assert changed.json()["id"] == test_user.id


def test_email_matching_ignores_letter_case(client, db, test_user, supabase_jwks):
    response = _me(client, _es256_token(_supabase_claims(email=test_user.email.upper())))
    assert response.json()["id"] == test_user.id
    assert db.query(User).count() == 1


def test_new_supabase_users_are_provisioned_already_bound(client, db, supabase_jwks):
    claims = _supabase_claims()
    assert _me(client, _es256_token(claims)).status_code == 200
    assert db.query(User).one().auth_subject == claims["sub"]


def test_admin_check_uses_the_same_binding(client, db, test_user, supabase_jwks):
    test_user.is_admin = True
    db.commit()
    assert _me(client, _es256_token(_supabase_claims(email=test_user.email))).status_code == 200
    genuine = _es256_token(_supabase_claims(email=test_user.email))
    assert client.get("/admin/reports/overview", headers={"Authorization": f"Bearer {genuine}"}).status_code == 200
    forged = _es256_token(_supabase_claims(email=test_user.email, sub=OTHER_SUBJECT))
    assert client.get("/admin/reports/overview", headers={"Authorization": f"Bearer {forged}"}).status_code == 403
