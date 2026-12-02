from sqlalchemy import URL, create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from app.config import settings


def build_database_url(cfg) -> URL:
    """The connection URL for a Settings object (used by the app, Alembic and the dev-target gate)."""
    sqlite = cfg.DATABASE_DIALECT.startswith("sqlite")
    return URL.create(
        drivername=cfg.DATABASE_DIALECT,
        username=None if sqlite else cfg.DATABASE_USER,
        password=None if sqlite else cfg.DATABASE_PASSWORD,
        host=None if sqlite else cfg.DATABASE_HOST,
        port=None if sqlite else cfg.DATABASE_PORT,
        database=cfg.DATABASE_NAME,
    )


is_sqlite = settings.DATABASE_DIALECT.startswith("sqlite")
SQL_DATABASE_URL = build_database_url(settings)

# Create the SQLAlchemy engine. Supports SQLite (for local testing/dev) and PostgreSQL.
if is_sqlite:
    engine = create_engine(SQL_DATABASE_URL, connect_args={"check_same_thread": False})
else:
    # Supabase's pooler and network middleboxes close idle connections, so a
    # connection is checked before use and recycled well before such timeouts.
    # The pool stays small: Supabase limits connections per project.
    engine = create_engine(
        SQL_DATABASE_URL,
        pool_pre_ping=True,
        pool_recycle=300,
        pool_size=5,
        max_overflow=5,
        pool_timeout=15,
        connect_args={"connect_timeout": 10, "application_name": "convoysync-api"},
    )

# SessionLocal is a factory for generating new database sessions.
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Base class for our SQLAlchemy models. All models will inherit from this.
Base = declarative_base()


def get_db():
    """
    FastAPI dependency that provides a database session for a request.
    It yields the session and ensures it is closed after the request is complete.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
