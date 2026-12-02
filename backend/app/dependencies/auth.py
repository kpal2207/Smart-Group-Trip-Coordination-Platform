import re

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.user import User
from app.services.auth import decode_access_token

# Define the HTTP Bearer scheme for Swagger UI
security = HTTPBearer(auto_error=False)


def _extract_verified_email(payload: dict) -> str | None:
    """
    Extract an email identity from trusted top-level JWT claims only.
    - Supabase tokens place the verified address in top-level 'email'.
    - Local HS256 tokens place the user's email in 'sub'.
    Never falls back to mutable 'user_metadata.email' (users can edit it).
    Non-string or oversized values (users.email is VARCHAR(255)) are rejected.
    """
    for claim in ("email", "sub"):
        value = payload.get(claim)
        if isinstance(value, str) and "@" in value and len(value) <= 255:
            return value

    return None


_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def _extract_auth_subject(payload: dict) -> str | None:
    """Supabase Auth's user id (a UUID in ``sub``); server-issued tokens have none."""
    value = payload.get("sub")
    if isinstance(value, str) and _UUID.match(value.lower()):
        return value.lower()
    return None


def get_current_user(
    db: Session = Depends(get_db),
    token: HTTPAuthorizationCredentials | None = Depends(security)
) -> User:
    """
    FastAPI dependency: extract and validate JWT from Authorization header.
    Returns the authenticated User object.

    Usage by ANY module (Trip, Expense, etc.):
        @router.get('/some-endpoint')
        def endpoint(current_user: User = Depends(get_current_user)):
            # current_user.id, current_user.email, current_user.name are available
            ...

    Raises HTTPException 401 if token is missing, invalid, or expired.
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if token is None:
        raise credentials_exception

    # Decode token to get payload
    payload = decode_access_token(token.credentials)
    if payload is None:
        raise credentials_exception

    email = _extract_verified_email(payload)
    if email is None:
        raise credentials_exception

    return _resolve_account(db, email, _extract_auth_subject(payload), payload)


def _find_user_by_email(db: Session, email: str) -> User | None:
    """Case-insensitive match, preferring an exact one (mirrors the RLS helper)."""
    return (
        db.query(User)
        .filter(func.lower(User.email) == email.lower())
        .order_by((User.email == email).desc(), User.id)
        .first()
    )


def _resolve_account(db: Session, email: str, subject: str | None, payload: dict) -> User:
    """Map verified token claims to exactly one account.

    Supabase tokens carry an immutable user id (``sub``). The first Supabase
    sign-in binds it to the account with the same email; from then on only
    that Supabase user can use the account, even if someone else later
    registers the same address. Server-issued tokens have no Supabase id and
    match by email.
    """
    if subject is not None:
        user = db.query(User).filter(User.auth_subject == subject).first()
        if user is not None:
            return user

    user = _find_user_by_email(db, email)
    if user is not None:
        if subject is None or user.auth_subject == subject:
            return user
        if user.auth_subject is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This email address is linked to a different sign-in account.",
            )
        user.auth_subject = subject
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Your account is being linked by another request. Please try again.",
            ) from None
        db.refresh(user)
        return user

    # Auto-provision user from Supabase authenticated token (e.g. Google Login)
    metadata = payload.get("user_metadata")
    if not isinstance(metadata, dict):
        metadata = {}
    name = metadata.get("name") or metadata.get("full_name")
    if not isinstance(name, str) or not name.strip():
        name = email.split("@")[0]
    name = name.strip()[:100]  # users.name is VARCHAR(100)
    user = User(name=name, email=email, password_hash="supabase_managed", auth_subject=subject)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # Another request may have created this account after our lookup.
        user = (
            db.query(User).filter(User.auth_subject == subject).first() if subject else None
        ) or _find_user_by_email(db, email)
        if user is None or (subject is not None and user.auth_subject not in (None, subject)):
            raise
    else:
        db.refresh(user)
    return user


def require_admin(
    db: Session = Depends(get_db),
    token: HTTPAuthorizationCredentials | None = Depends(security),
) -> User:
    """
    FastAPI dependency: ensure the authenticated user has admin privileges
    using only trusted top-level identity claims (never mutable user_metadata).
    Raises 401 if unauthenticated, or 403 if identity is unverified or not admin.
    """
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(token.credentials)
    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    verified_email = _extract_verified_email(payload)
    if not verified_email:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges require a verified identity claim",
        )

    # Same account rule as every other request, including the Supabase id binding.
    user = _resolve_account(db, verified_email, _extract_auth_subject(payload), payload)
    if not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required",
        )

    return user
