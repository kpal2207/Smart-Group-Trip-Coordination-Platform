from pathlib import Path
from typing import Literal

from pydantic import AnyHttpUrl, Field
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

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parent.parent / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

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
