from pathlib import Path
from typing import Literal

from pydantic import AnyHttpUrl, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """
    Application settings loaded from environment variables or .env file.
    Using pydantic-settings for validation and type safety.
    """

    ENVIRONMENT: Literal["development", "staging", "production"] = "development"
    DATABASE_DIALECT: str = "postgresql"
    DATABASE_USER: str
    DATABASE_PASSWORD: str
    DATABASE_HOST: str
    DATABASE_PORT: int = 5432
    DATABASE_NAME: str = "postgres"
    SUPABASE_URL: str = ""
    # Signs server-issued HS256 tokens; generate with `openssl rand -hex 32`.
    SECRET_KEY: str = Field(min_length=32)
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = ""
    SERVE_STATIC_FRONTEND: bool = False
    FRONTEND_DIST_DIR: str = ""
    OVERPASS_API_URL: AnyHttpUrl = AnyHttpUrl("https://overpass-api.de/api/interpreter")
    OSRM_BASE_URL: AnyHttpUrl = AnyHttpUrl("https://router.project-osrm.org")
    # Nominatim-compatible geocoder for the map location picker (see services/geocoding.py).
    GEOCODER_BASE_URL: AnyHttpUrl = AnyHttpUrl("https://nominatim.openstreetmap.org")
    # Where new trip files are stored. "database" keeps the original PostgreSQL
    # storage; "supabase" stores them in a private Supabase Storage bucket and
    # needs SUPABASE_URL plus the server-only service-role (secret) key.
    TRIP_FILE_STORAGE: Literal["database", "supabase"] = "database"
    SUPABASE_SERVICE_ROLE_KEY: SecretStr = SecretStr("")
    SUPABASE_STORAGE_BUCKET: str = Field(default="trip-files", pattern=r"^[a-z0-9][a-z0-9-]{1,62}$")
    # Optional server-side key used only by the Gemini itinerary draft endpoint.
    GEMINI_API_KEY: SecretStr = SecretStr("")
    GEMINI_MODEL: str = "gemini-2.5-flash"

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parent.parent / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def require_storage_credentials(self):
        if self.TRIP_FILE_STORAGE == "supabase" and not (
            self.SUPABASE_URL.strip() and self.SUPABASE_SERVICE_ROLE_KEY.get_secret_value().strip()
        ):
            raise ValueError("TRIP_FILE_STORAGE=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
        return self

    def get_cors_origins(self) -> list[str]:
        origins: list[str] = []
        if self.FRONTEND_URL:
            origins.append(self.FRONTEND_URL.strip())
        if self.CORS_ORIGINS:
            for item in self.CORS_ORIGINS.split(","):
                cleaned = item.strip()
                if cleaned and cleaned not in origins:
                    origins.append(cleaned)
        return origins

    def get_frontend_dist_path(self) -> Path | None:
        if self.FRONTEND_DIST_DIR:
            candidate = Path(self.FRONTEND_DIST_DIR)
            return candidate if candidate.is_dir() else None

        backend_root = Path(__file__).resolve().parent.parent
        for candidate in (
            backend_root / "static",
            backend_root.parent / "frontend" / "dist",
        ):
            if candidate.is_dir():
                return candidate
        return None


settings = Settings()
