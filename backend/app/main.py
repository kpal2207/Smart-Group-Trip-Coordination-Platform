"""FastAPI entry point for the Trip Management System."""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

import app.models  # Register all SQLAlchemy models.
from app.config import settings
from app.dependencies.realtime import install_change_announcements
from app.http_hardening import install_http_hardening
from app.routers import (
    admin, auth, bookings, checklists, collaboration, costs, expense, itinerary,
    geocoding, journal, sos, telemetry, transports, travel_workspace, trip, trip_files,
)


def configure_static_frontend(target_app: FastAPI, dist_path: Path) -> None:
    """Serve built frontend static assets and SPA fallback from FastAPI."""
    dist_resolved = dist_path.resolve()
    index_file = dist_resolved / "index.html"
    if not index_file.is_file():
        return

    assets_dir = dist_resolved / "assets"
    if assets_dir.is_dir():
        target_app.mount(
            "/assets",
            StaticFiles(directory=str(assets_dir)),
            name="frontend-assets",
        )

    @target_app.get("/", include_in_schema=False)
    def serve_frontend_root():
        return FileResponse(index_file)

    @target_app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend_spa(full_path: str):
        candidate = (dist_resolved / full_path).resolve()
        if not candidate.is_relative_to(dist_resolved):
            raise HTTPException(status_code=404, detail="Not found")
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(index_file)


IS_PRODUCTION = settings.ENVIRONMENT == "production"

app = FastAPI(
    title="ConvoySync API",
    description="Backend API for group trips: planning, expenses, convoy GPS, files and SOS.",
    version="1.2.0",
    # The interactive docs list every endpoint; keep them off in production.
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)

# Middleware added later wraps earlier middleware, so CORS (added last) is the
# outermost layer and every response, including generic 500s, gets CORS headers.
install_change_announcements(app)
install_http_hardening(app, production=IS_PRODUCTION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    # The API authenticates with Bearer tokens, never cookies.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

app.include_router(auth.router)
app.include_router(trip.router)
app.include_router(itinerary.router)
app.include_router(bookings.router)
app.include_router(transports.router)
app.include_router(trip_files.router)
app.include_router(checklists.router)
app.include_router(collaboration.router)
app.include_router(journal.router)
app.include_router(travel_workspace.router)
app.include_router(expense.router)
app.include_router(costs.router)
app.include_router(telemetry.router)
app.include_router(geocoding.router)
app.include_router(sos.router)
app.include_router(admin.router)


@app.get("/health", tags=["Health"])
def health():
    """Environment-aware health-check endpoint."""
    return {
        "status": "ok",
        "environment": settings.ENVIRONMENT,
    }


_static_dist_path = (
    settings.get_frontend_dist_path() if settings.SERVE_STATIC_FRONTEND else None
)
if _static_dist_path is not None and (_static_dist_path / "index.html").is_file():
    configure_static_frontend(app, _static_dist_path)
else:

    @app.get("/", tags=["Health"])
    def root():
        """Health-check / info endpoint."""
        return {"message": "ConvoySync API", "docs": None if IS_PRODUCTION else "/docs"}
