from fastapi import APIRouter, Depends
from app.models.user import User
from app.schemas.auth import UserResponse, MessageResponse
from app.dependencies.auth import get_current_user

router = APIRouter(prefix="/auth", tags=["Authentication"])

# Sign-up and sign-in are handled by Supabase Auth (email and Google). The
# backend only verifies Supabase-issued tokens; it has no password endpoints.

@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)):
    """
    Get the currently authenticated user's profile.
    """
    return current_user

@router.post("/logout", response_model=MessageResponse)
def logout(current_user: User = Depends(get_current_user)):
    """
    Logout the user.
    NOTE: JWT is stateless, so this endpoint mainly serves as a client-side marker.
    The client should discard the token upon receiving a successful response.
    """
    return MessageResponse(message="Successfully logged out")
