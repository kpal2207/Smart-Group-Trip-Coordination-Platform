"""Run the real API against a throwaway SQLite file for browser (Playwright) tests.

    python -m scripts.e2e_server --db /tmp/.../e2e.db --port 8001

Every setting is pinned here, so backend/.env (which may hold production
credentials) is never read. The database must be a new file in a temporary
directory; it is created from the models and deleted by the test runner.
Only server-signed HS256 test tokens are accepted (SUPABASE_URL is empty);
the browser tests emulate Supabase Auth by returning such tokens.
"""

import argparse
import os
import sys
import tempfile
from pathlib import Path

E2E_SECRET_KEY = "e2e-only-secret-key-0123456789abcdef-not-for-production"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--db", required=True, help="New SQLite file inside a temporary directory.")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--frontend-origin", default="http://127.0.0.1:5174")
    args = parser.parse_args()

    db_path = Path(args.db).resolve()
    temp_roots = {Path(tempfile.gettempdir()).resolve(), Path("/tmp").resolve()}
    if not any(db_path.is_relative_to(root) for root in temp_roots) or db_path.suffix != ".db":
        parser.error("--db must be a .db file inside a temporary directory")

    os.environ.update({
        "DATABASE_DIALECT": "sqlite", "DATABASE_USER": "", "DATABASE_PASSWORD": "", "DATABASE_HOST": "",
        "DATABASE_PORT": "0", "DATABASE_NAME": str(db_path),
        "SECRET_KEY": E2E_SECRET_KEY, "ALGORITHM": "HS256", "ACCESS_TOKEN_EXPIRE_MINUTES": "60",
        "FRONTEND_URL": args.frontend_origin, "CORS_ORIGINS": "", "SUPABASE_URL": "",
        "OSRM_BASE_URL": "http://127.0.0.1:9", "OVERPASS_API_URL": "http://127.0.0.1:9/interpreter",
        "GEOCODER_BASE_URL": "http://127.0.0.1:9",
        "ENVIRONMENT": "development", "SERVE_STATIC_FRONTEND": "false", "FRONTEND_DIST_DIR": "",
        "TRIP_FILE_STORAGE": "database", "SUPABASE_SERVICE_ROLE_KEY": "", "SUPABASE_STORAGE_BUCKET": "trip-files",
    })
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

    from app.config import Settings, settings
    missing = [name for name in Settings.model_fields if name not in os.environ]
    if missing:
        parser.error(f"unpinned settings would be read from backend/.env: {missing}")
    assert settings.DATABASE_NAME == str(db_path)

    import uvicorn
    from sqlalchemy import create_engine

    import app.models  # noqa: F401
    from app.database import Base

    engine = create_engine(f"sqlite:///{db_path}")
    Base.metadata.create_all(engine)
    engine.dispose()
    uvicorn.run("app.main:app", host="127.0.0.1", port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
