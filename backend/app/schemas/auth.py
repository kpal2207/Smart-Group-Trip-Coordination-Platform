from pydantic import BaseModel, ConfigDict

class UserResponse(BaseModel):
    """
    Schema for returning user data. Note that it does not include password_hash.
    """
    id: int
    name: str
    email: str
    is_admin: bool = False
    
    # Allows reading data directly from SQLAlchemy models
    model_config = ConfigDict(from_attributes=True)

class MessageResponse(BaseModel):
    message: str
