"""HTTP-level hardening shared by every API response.

* Security headers suited to a JSON API (the SPA's own headers are set by Vercel).
* Authenticated responses are never stored by browsers or shared caches.
* Unexpected exceptions become a generic JSON 500 *inside* the CORS layer, so
  the browser shows "something went wrong" instead of a misleading CORS error,
  and no stack trace or internal detail reaches the client.
"""

import logging
import uuid

from fastapi import FastAPI
from fastapi.responses import JSONResponse

logger = logging.getLogger("app.errors")

API_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-site",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
}
HSTS = "max-age=31536000; includeSubDomains"


def install_http_hardening(app: FastAPI, *, production: bool) -> None:
    @app.middleware("http")
    async def harden_responses(request, call_next):
        try:
            response = await call_next(request)
        except Exception:  # noqa: BLE001 - last-resort guard; details go to the log only
            reference = uuid.uuid4().hex[:12]
            logger.exception("Unhandled error %s on %s %s", reference, request.method, request.url.path)
            response = JSONResponse(
                status_code=500,
                content={"detail": "Something went wrong on our side. Please try again.", "reference": reference},
            )
        for name, value in API_SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        if production:
            response.headers.setdefault("Strict-Transport-Security", HSTS)
        if "authorization" in request.headers:
            response.headers.setdefault("Cache-Control", "private, no-store")
        return response
