"""Shared per-user request counters (fixed windows) for abuse limits."""

from sqlalchemy import BigInteger, Column, Integer, PrimaryKeyConstraint, String

from app.database import Base


class RateLimitCounter(Base):
    __tablename__ = "rate_limit_counters"

    scope = Column(String(32), nullable=False)
    subject = Column(String(64), nullable=False)
    window_start = Column(BigInteger, nullable=False)  # Unix seconds, multiple of the window length
    hits = Column(Integer, nullable=False, default=0)

    __table_args__ = (PrimaryKeyConstraint("scope", "subject", "window_start", name="pk_rate_limit_counters"),)
