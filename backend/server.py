from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).parent / ".env")

import asyncio
import os
import time
import logging
import hmac
from datetime import datetime, timezone
from urllib.parse import urlparse
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from core import db, client
import routes_auth, routes_public, routes_store, routes_super, routes_media, routes_v3_store, routes_v3_public, routes_v3_super

logging.basicConfig(level=logging.INFO)
app = FastAPI(title="Amperaa Review API")

origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(CORSMiddleware, allow_origins=[o for o in origins if o != "*"],
                   allow_origin_regex=".*" if "*" in origins else None,
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def csrf_origin_guard(request: Request, call_next):
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and (request.cookies.get("access_token") or request.cookies.get("refresh_token")):
        origin = request.headers.get("origin")
        if origin:
            host = urlparse(origin).netloc
            allowed = {request.headers.get("host"), request.headers.get("x-forwarded-host")}
            allowed |= {urlparse(o).netloc for o in origins if o != "*"}
            if host not in allowed and not await db.store_domains.find_one({"hostname": host.split(":")[0], "status": "active"}):
                return JSONResponse({"detail": "Cross-origin request blocked"}, status_code=403)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.url.path.startswith("/api/") and "cache-control" not in resp.headers:
        resp.headers["Cache-Control"] = "no-store"
    return resp


for r in (routes_auth.router, routes_public.router, routes_store.router, routes_super.router, routes_media.router,
          routes_v3_store.router, routes_v3_public.router, routes_v3_super.router):
    app.include_router(r)


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "status": "healthy",
        "app": "amperaa-review"
    }


@app.get("/api/health/db")
async def health_db():
    t0 = time.perf_counter()
    try:
        await db.command("ping")
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {
            "ok": True,
            "status": "connected",
            "database": db.name,
            "latency_ms": latency_ms
        }
    except Exception as e:
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return JSONResponse(
            status_code=503,
            content={
                "ok": False,
                "status": "disconnected",
                "error": str(e),
                "latency_ms": latency_ms
            }
        )


@app.post("/api/health/init-db")
async def init_db(request: Request):
    # Optional on-demand trigger to run indexes and seeds without blocking startup
    auth_header = request.headers.get("Authorization", "")
    secret = os.environ.get("JWT_SECRET", "")
    if auth_header != f"Bearer {secret}":
        return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    from seed import ensure_indexes, seed_all
    await ensure_indexes()
    await seed_all()
    return {"ok": True, "message": "Database indexes and seed data initialized successfully"}


DEFAULT_THIRD_PARTY_KEY = "JNaUDKT}rmP@92Z6*#WUu1aQNdllbYh);vTW*Ty;QH41[3z,C]F=:P$F5M@3sZ(4XJx-[wcayWZg{Gy#f$)l)"


@app.get("/amperaa-cold-start-nerver-diese")
@app.post("/amperaa-cold-start-nerver-diese")
@app.get("/api/amperaa-cold-start-nerver-diese")
@app.post("/api/amperaa-cold-start-nerver-diese")
async def amperaa_cold_start_keepalive(request: Request):
    """
    Dedicated cold-start bypass and keep-alive ping endpoint.
    Protected by third_party_key (headers or query params).
    Zero user login restrictions.
    Performs active DB ping to ensure connection pool stays open and warm.
    Returns response time and database latency.
    """
    t0 = time.perf_counter()
    expected_key = os.environ.get("THIRD_PARTY_KEY") or os.environ.get("third_party_key") or DEFAULT_THIRD_PARTY_KEY

    # Check headers and query parameters for third_party_key
    incoming_key = (
        request.headers.get("x-third-party-key")
        or request.headers.get("third-party-key")
        or request.headers.get("third_party_key")
        or request.headers.get("x-api-key")
        or request.query_params.get("third_party_key")
        or request.query_params.get("key")
    )
    if not incoming_key:
        auth_header = request.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            incoming_key = auth_header[7:].strip()
        elif auth_header:
            incoming_key = auth_header.strip()

    if not incoming_key or not hmac.compare_digest(str(incoming_key).strip(), str(expected_key).strip()):
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return JSONResponse(
            status_code=401,
            headers={
                "X-Response-Time": f"{latency_ms}ms",
                "Cache-Control": "no-store, no-cache, must-revalidate",
            },
            content={
                "ok": False,
                "status": "unauthorized",
                "error": "Unauthorized: invalid or missing third_party_key header.",
                "response_time_ms": latency_ms,
            }
        )

    # Active DB warm-up ping to keep the Motor pool and event loop alive
    db_start = time.perf_counter()
    db_status = "connected"
    try:
        await db.command("ping")
        db_latency_ms = round((time.perf_counter() - db_start) * 1000, 2)
    except Exception as e:
        db_status = f"error: {e}"
        db_latency_ms = round((time.perf_counter() - db_start) * 1000, 2)

    total_latency_ms = round((time.perf_counter() - t0) * 1000, 2)

    return JSONResponse(
        status_code=200,
        headers={
            "X-Response-Time": f"{total_latency_ms}ms",
            "X-Cold-Start-Bypassed": "true",
            "Server-Timing": f"total;dur={total_latency_ms}, db;dur={db_latency_ms}",
            "Cache-Control": "no-store, no-cache, must-revalidate",
        },
        content={
            "ok": True,
            "status": "warm",
            "cold_start_bypassed": True,
            "response_time_ms": total_latency_ms,
            "db_latency_ms": db_latency_ms,
            "db_status": db_status,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "endpoint": request.url.path,
            "message": "Cold start bypassed successfully. Server and database connection pool are active."
        }
    )


@app.on_event("startup")
async def startup():
    # Warm up MongoDB connection pool in the background without blocking FastAPI initialization
    try:
        asyncio.create_task(db.command("ping"))
    except Exception as e:
        logging.warning("Background MongoDB warm-up ping failed: %s", e)

    # Only run heavy indexing and seed migration if explicitly requested via environment variable
    if os.environ.get("AUTO_SEED", "0").lower() in ("1", "true"):
        try:
            from seed import ensure_indexes, seed_all
            await ensure_indexes()
            await seed_all()
        except Exception as e:
            logging.error("Auto-seed on startup failed: %s", e)


@app.on_event("shutdown")
async def shutdown():
    # On serverless platforms like Vercel, do NOT prematurely close the global connection pool
    # so thawed containers can reuse connection resources cleanly.
    pass
