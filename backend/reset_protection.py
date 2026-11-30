"""Opt-in protection for an operator-managed database bootstrap/reset."""
from fastapi.responses import JSONResponse


async def managed_bootstrap(database):
    return bool(await database.settings.find_one({"_id": "global", "bootstrap_managed": True}, {"_id": 1}))


async def reset_maintenance_response(database, path):
    if not path.startswith("/api/") or path == "/api/health":
        return None
    if await database.settings.find_one({"_id": "global", "reset_in_progress": True}, {"_id": 1}):
        return JSONResponse({"detail": "The application is temporarily unavailable while its data is being prepared. Please try again shortly."},
                            status_code=503, headers={"Retry-After": "60", "Cache-Control": "no-store"})
    return None
