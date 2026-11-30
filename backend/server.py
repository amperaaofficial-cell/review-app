print("Boot: loading API module", flush=True)
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).parent / ".env")

import os
import logging
from urllib.parse import urlparse
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

print("Boot: loading database client", flush=True)
from core import db, client
print("Boot: database client loaded", flush=True)
from seed import ensure_indexes, seed_all
from startup_indexes import ensure_indexes_with_retry
from store_codes import backfill_store_codes
from reset_protection import reset_maintenance_response
import routes_auth, routes_public, routes_store, routes_super, routes_media, routes_v3_store, routes_v3_public, routes_v3_super
import routes_cooldowns, routes_review_analytics
from review_cooldowns import migrate_cooldowns
import store_customers
import routes_hospitality

print("Boot: route modules loaded", flush=True)
logging.basicConfig(level=logging.INFO)
app = FastAPI(title="Amperaa Review API")

origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(CORSMiddleware, allow_origins=[o for o in origins if o != "*"],
                   allow_origin_regex=".*" if "*" in origins else None,
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def csrf_origin_guard(request: Request, call_next):
    maintenance = await reset_maintenance_response(db, request.url.path)
    if maintenance is not None:
        return maintenance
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
          routes_v3_store.router, routes_v3_public.router, routes_v3_super.router, routes_hospitality.router, store_customers.router, routes_cooldowns.router, routes_review_analytics.router):
    app.include_router(r)


@app.get("/api/health")
async def health():
    return {"ok": True, "app": "amperaa-review"}


@app.on_event("startup")
async def startup():
    logging.warning("Startup: ensuring existing database indexes")
    await ensure_indexes_with_retry(ensure_indexes)
    logging.warning("Startup: assigning missing store codes")
    await backfill_store_codes(db)
    logging.warning("Startup: existing seed and backfills")
    await seed_all()
    logging.warning("Startup: store cooldown migration")
    await migrate_cooldowns()
    logging.warning("Startup: ready")


@app.on_event("shutdown")
async def shutdown():
    client.close()
