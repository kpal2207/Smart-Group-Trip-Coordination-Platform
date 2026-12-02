from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, Integer, String, DateTime, UniqueConstraint
from app.database import Base

class User(Base):
    """
    SQLAlchemy model representing a user in the database.
    """
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    name = Column(String(100), nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    is_admin = Column(Boolean, default=False, server_default="false", nullable=False)
    # Supabase Auth user id (JWT `sub`), recorded on first Supabase sign-in.
    # Once set, only that Supabase user can sign in to this account.
    auth_subject = Column(String(64), nullable=True)
    
    # Store creation and update timestamps
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (UniqueConstraint("auth_subject", name="uq_users_auth_subject"),)
