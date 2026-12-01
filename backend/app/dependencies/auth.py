from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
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
    Never falls back to mutable 'user_metadata.email'.
    """
    top_email = payload.get("email")
    if isinstance(top_email, str) and "@" in top_email:
        return top_email

    sub = payload.get("sub")
    if isinstance(sub, str) and "@" in sub:
        return sub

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
    if not email:
        # Preserve ordinary user auth fallback for legacy tokens with UUID sub
        metadata = payload.get("user_metadata", {})
        if isinstance(metadata, dict):
            meta_email = metadata.get("email")
            if isinstance(meta_email, str) and "@" in meta_email:
                email = meta_email

    if not email or "@" not in email:
        raise credentials_exception

    # Look up user in DB
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        # Auto-provision user from Supabase authenticated token (e.g. Google Login)
        metadata = payload.get("user_metadata", {})
        name = metadata.get("name") or metadata.get("full_name") or email.split("@")[0]
        user = User(
            name=name,
            email=email,
            password_hash="supabase_managed",
        )
        db.add(user)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            # Another request may have created this account after our lookup.
            user = db.query(User).filter(User.email == email).first()
            if user is None:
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

    user = db.query(User).filter(User.email == verified_email).first()
    if user is None or not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required",
        )

    return user
