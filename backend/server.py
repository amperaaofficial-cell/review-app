from mongo_driver import close_client
from time import perf_counter
MODULE_STARTED = perf_counter()
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).parent / ".env")

import os
import logging
from runtime_config import production, configure_safe_logging
from security_policy import approved_origin, validate_security, ApprovedCORSMiddleware
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.gzip import GZipMiddleware
from pymongo.errors import PyMongoError
from deployment_config import validate_database_access

print("Boot: loading database client", flush=True)
from core import db, client
print("Boot: database client loaded", flush=True)
from reset_protection import reset_maintenance_response
import routes_auth, routes_public, routes_store, routes_super, routes_media, routes_v3_store, routes_v3_public, routes_v3_super
import routes_cooldowns, routes_review_analytics
import store_customers
import routes_hospitality
import routes_bootstrap

print("Boot: route modules loaded", flush=True)
logging.basicConfig(level=logging.INFO)
app = FastAPI(
    # Vercel supplies an OpenTelemetry logger API incompatible with FastAPI's
    # native log instrumentation. Keep application/runtime logs and request traces.
    telemetry={"logs": False},
    title="Amperaa Review API",  # gitleaks:allow -- public documentation title
    docs_url=None if production() else "/docs",
    redoc_url=None if production() else "/redoc",
    openapi_url=None if production() else "/openapi.json",
)

app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(ApprovedCORSMiddleware)

@app.middleware("http")
async def csrf_origin_guard(request: Request, call_next):
    started = perf_counter()
    try:
        return await guarded_response(request, call_next, started)
    except PyMongoError:
        # Driver exceptions may contain connection hosts or command values.
        logging.getLogger(__name__).warning("Database operation unavailable")
        return JSONResponse({"detail": "Service temporarily unavailable"}, status_code=503,
                            headers={"Cache-Control": "no-store", "Retry-After": "5", "X-Content-Type-Options": "nosniff"})


async def guarded_response(request, call_next, started):
    maintenance = None if request.url.path == "/api/ready" else await reset_maintenance_response(db, request.url.path)
    if maintenance is not None:
        return maintenance
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and (request.cookies.get("access_token") or request.cookies.get("refresh_token")):
        # Origin validation is the CSRF defense for HttpOnly cookie mutations.
        # Signed webhooks and bearer-only integrations do not carry these cookies.
        if not await approved_origin(request.headers.get("origin"), db):
            return JSONResponse({"detail": "An approved Origin is required"}, status_code=403, headers={"Cache-Control": "no-store"})
    resp = await call_next(request)
    resp.headers["Server-Timing"] = f"app;dur={(perf_counter() - started) * 1000:.2f}"
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("Permissions-Policy", 'camera=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com"), microphone=(self)')
    # Widgets intentionally embed; console and account pages cannot be framed.
    if not request.url.path.startswith("/embed/"):
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    if production():
        resp.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    resp.headers.setdefault("Content-Security-Policy-Report-Only", "default-src 'self'; script-src 'self' https://accounts.google.com https://checkout.razorpay.com; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self' https:; frame-src https://accounts.google.com https://www.google.com https://api.razorpay.com; object-src 'none'; base-uri 'self'")
    if request.url.path.startswith("/api/") and "cache-control" not in resp.headers:
        resp.headers["Cache-Control"] = "no-store"
    return resp


for r in (routes_auth.router, routes_public.router, routes_store.router, routes_super.router, routes_media.router,
          routes_v3_store.router, routes_v3_public.router, routes_v3_super.router, routes_hospitality.router, store_customers.router, routes_cooldowns.router, routes_review_analytics.router):
    app.include_router(r)
app.include_router(routes_bootstrap.router)


@app.get("/api/health")
async def health():
    return {"ok": True, "app": "amperaa-review"}


@app.on_event("startup")
async def startup():
    validate_security()
    configure_safe_logging()
    await validate_database_access(db)
    logging.info("API module ready duration_ms=%.2f; provisioning is an explicit maintenance command", (perf_counter() - MODULE_STARTED) * 1000)


@app.get("/api/ready")
async def ready():
    import asyncio
    try:
        await asyncio.wait_for(db.command("ping"), timeout=2)
    except Exception:
        return JSONResponse({"ok": False}, status_code=503, headers={"Cache-Control": "no-store"})
    return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})


@app.on_event("shutdown")
async def shutdown():
    await close_client(client)
