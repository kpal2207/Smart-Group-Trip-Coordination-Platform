import json
import urllib.request
from datetime import datetime, timedelta, timezone
from jose import jwt
from jose.exceptions import JOSEError
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from app.config import settings

# Initialize password hasher with Argon2
password_hash_manager = PasswordHash((Argon2Hasher(),))

_jwks_cache = None


def _get_supabase_jwks(supabase_url: str):
    global _jwks_cache
    if _jwks_cache:
        return _jwks_cache
    if not supabase_url:
        return None
    try:
        url = supabase_url.rstrip("/") + "/auth/v1/.well-known/jwks.json"
        req = urllib.request.Request(url, headers={"User-Agent": "FastAPI-Backend"})
        with urllib.request.urlopen(req, timeout=5) as response:
            _jwks_cache = json.loads(response.read().decode("utf-8"))
            return _jwks_cache
    except Exception:
        return None


def hash_password(password: str) -> str:
    """Hash a password using Argon2 via pwdlib."""
    return password_hash_manager.hash(password)


def create_access_token(data: dict, expires_delta: timedelta | None = None) -> str:
    """
    Create a JWT access token. Include 'sub' (user email) and 'exp' in payload.
    """
    to_encode = data.copy()
    
    # Set expiration time
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        
    to_encode.update({"exp": expire})
    
    # Encode the JWT using the secret key and algorithm from settings
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return encoded_jwt


# Supabase signs user access tokens with an asymmetric ES256 key published in
# its JWKS. Accepting only ES256 there prevents algorithm-confusion attacks
# (e.g. an HS256 token "signed" with public key material).
SUPABASE_JWT_ALGORITHMS = ["ES256"]
_DECODE_OPTIONS = {"require_exp": True}


def decode_access_token(token: str) -> dict | None:
    """
    Decode and validate a JWT. Returns the claims, or None for any token that is
    malformed, expired, incorrectly signed or uses a disallowed algorithm.

    1. Server-issued HS256 tokens signed with SECRET_KEY (used by the test suite).
    2. Supabase ES256 tokens verified against the project's JWKS.
    """
    try:
        return jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM], options=_DECODE_OPTIONS
        )
    except (JOSEError, ValueError, TypeError):
        # JOSEError covers JWTError, JWKError, ExpiredSignatureError, etc.
        pass

    if settings.SUPABASE_URL:
        jwks = _get_supabase_jwks(settings.SUPABASE_URL)
        if jwks:
            try:
                return jwt.decode(
                    token,
                    jwks,
                    algorithms=SUPABASE_JWT_ALGORITHMS,
                    options={**_DECODE_OPTIONS, "verify_aud": False},
                )
            except (JOSEError, ValueError, TypeError):
                pass

    return None
