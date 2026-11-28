"""Stable QR destinations, including compatibility for older table records."""
import os
import re
from urllib.parse import urlencode, urlsplit

DEFAULT_PATHS = {"store": "", "counter": "", "campaign": "", "review": "review",
                 "menu": "explore", "catalog": "explore", "product": "explore",
                 "feedback": "feedback", "offer": "rewards", "loyalty": "rewards",
                 "table": "explore", "booking": "book"}
ALIASES = {"store": "", "menu": "explore", "offer": "rewards", "offers": "rewards",
           "loyalty": "rewards", "booking": "book", "contact": "info", "catalog": "explore", "product": "explore"}


def effective_qr_kind(q):
    # Preserve existing printed codes. Only old home/menu links with an explicit
    # numbered table label qualify for compatibility with table ordering.
    if (q.get("kind") == "store" and (q.get("target") or "").strip("/") in ("", "store", "menu", "explore")
            and re.fullmatch(r"\s*table\s*(?:#|no\.?\s*)?\s*\d+\s*", q.get("label") or "", re.IGNORECASE)):
        return "table"
    return q.get("kind", "store")


def qr_path(q, slug):
    kind = effective_qr_kind(q)
    target = (q.get("target") or "").strip("/")
    path = ALIASES.get(target, target) if target else DEFAULT_PATHS.get(kind, "")
    # A legacy store target on a numbered table should open the menu.
    if kind == "table" and path in ("store", ""):
        path = "explore"
    return f"/s/{slug}" + (f"/{path}" if path else "") + "?" + urlencode({"src": "qr", "qr": q["code"]})


def legacy_frontend_origin(request):
    configured = os.environ.get("FRONTEND_URL", "").strip().rstrip("/")
    if configured and urlsplit(configured).scheme in ("http", "https"):
        return configured
    # A direct scan of an old API-port QR has no frontend Origin header.
    # Use only configured CORS origins, never a client-supplied redirect host.
    candidates = [o.strip().rstrip("/") for o in os.environ.get("CORS_ORIGINS", "").split(",")
                  if o.strip().startswith(("http://", "https://"))]
    same_host = [o for o in candidates if urlsplit(o).hostname == request.url.hostname]
    if str(request.url).startswith(tuple(o + "/" for o in same_host)):
        return ""
    return same_host[0] if same_host else ""
