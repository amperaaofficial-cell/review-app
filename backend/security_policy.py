import ipaddress
import os
from urllib.parse import urlsplit
from fastapi import HTTPException
from starlette.middleware.cors import CORSMiddleware
from runtime_config import production
from deployment_config import validate_database_target, validate_staging_integrations


def origin_value(value):
    try:
        parsed = urlsplit(value or "")
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            return None
        if production() and parsed.scheme != "https":
            return None
        port = parsed.port
        host = parsed.hostname.lower()
        if ":" in host:
            host = f"[{host}]"
        return f"{parsed.scheme}://{host}" + (f":{port}" if port and port != (443 if parsed.scheme == "https" else 80) else "")
    except ValueError:
        return None


def configured_origins():
    values = os.environ.get("CORS_ORIGINS", "").split(",") + [os.environ.get("PUBLIC_APP_ORIGIN", ""), os.environ.get("FRONTEND_URL", "")]
    return {origin for value in values if (origin := origin_value(value.strip()))}


async def approved_origin(value, database):
    origin = origin_value(value)
    if not origin:
        return False
    if origin in configured_origins():
        return True
    parsed = urlsplit(origin)
    # Verified custom domains are HTTPS only and never arbitrary alternate ports.
    return parsed.scheme == "https" and parsed.port in (None, 443) and bool(await database.store_domains.find_one(
        {"hostname": parsed.hostname, "status": "active"}, {"_id": 1}))


async def recovery_origin(request, database):
    candidate = os.environ.get("PUBLIC_APP_ORIGIN") or os.environ.get("FRONTEND_URL") or request.headers.get("origin")
    if not await approved_origin(candidate, database):
        raise HTTPException(400, "Password recovery requires an approved application origin")
    return origin_value(candidate)


def validate_security():
    validate_database_target()
    validate_staging_integrations()
    secret = os.environ.get("JWT_SECRET", "")
    if not secret:
        raise ValueError("JWT_SECRET is required")
    if production():
        if (len(secret.encode()) < 32 or len(set(secret)) < 10
                or any(marker in secret.lower() for marker in ("replace_with", "change-me", "changeme", "your-secret"))):
            raise ValueError("Production JWT_SECRET must be a strong random secret of at least 32 bytes")
        if os.environ.get("AUTH_COOKIE_SECURE", "true").lower() == "false":
            raise ValueError("Production authentication cookies must be Secure")
        raw = [x.strip() for x in os.environ.get("CORS_ORIGINS", "").split(",") if x.strip()]
        raw += [os.environ[name].strip() for name in ("PUBLIC_APP_ORIGIN", "FRONTEND_URL") if os.environ.get(name)]
        if not configured_origins() or any(not origin_value(x) for x in raw):
            raise ValueError("Configure explicit HTTPS production CORS origins; wildcard origins are forbidden")


def trusted_client_ip(request):
    peer = request.client.host if request.client else "unknown"
    # Vercel supplies this header at its own edge. Trust it only inside that
    # platform runtime, never merely because a request sends Vercel-like headers.
    # https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for
    if os.environ.get("VERCEL") == "1":
        edge = request.headers.get("x-vercel-forwarded-for", "")
        try:
            return str(ipaddress.ip_address(edge))
        except ValueError:
            pass
    try:
        address = ipaddress.ip_address(peer)
        networks = [ipaddress.ip_network(value.strip()) for value in os.environ.get("TRUSTED_PROXY_CIDRS", "").split(",") if value.strip()]
        if any(address in network for network in networks):
            # Walk right to left; the nearest untrusted hop is the client.
            chain = [ipaddress.ip_address(value.strip()) for value in request.headers.get("x-forwarded-for", "").split(",") if value.strip()]
            for hop in reversed(chain):
                if not any(hop in network for network in networks):
                    return str(hop)
    except ValueError:
        pass
    return peer


class ApprovedCORSMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        from core import db
        headers = dict(scope.get("headers", []))
        origin = headers.get(b"origin", b"").decode("latin1")
        allowed = await approved_origin(origin, db) if origin else False
        middleware = CORSMiddleware(self.app, allow_origins=[origin] if allowed else [], allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"], expose_headers=["Server-Timing", "ETag"])
        await middleware(scope, receive, send)
