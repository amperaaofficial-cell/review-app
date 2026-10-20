import os
import re
import hashlib
import unicodedata
from datetime import datetime, timezone, timedelta
from typing import Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError
from bson import ObjectId
from fastapi import HTTPException, Request, Depends, Response
from motor.motor_asyncio import AsyncIOMotorClient

client = AsyncIOMotorClient(os.environ["MONGO_URL"], maxPoolSize=50)
db = client[os.environ["DB_NAME"]]

JWT_ALG = "HS256"
ACCESS_MIN = 30
REFRESH_DAYS = 7
FEATURES = ["reviews", "qr_codes", "menu_catalog", "social_links", "stamp_cards", "rewards",
            "customer_auth", "analytics", "custom_domain"]
DEFAULT_FEATURES = {f: f in ("reviews", "qr_codes", "social_links", "analytics") for f in FEATURES}
OWNER_PERMS = ["edit_profile", "edit_branding", "edit_social", "manage_menu", "manage_stamps"]
DEFAULT_OWNER_PERMS = {p: True for p in OWNER_PERMS}
_ph = PasswordHasher()


def now():
    return datetime.now(timezone.utc)


def oid(v) -> ObjectId:
    try:
        return ObjectId(str(v))
    except Exception:
        raise HTTPException(404, "Not found")


def ser(doc):
    if isinstance(doc, list):
        return [ser(d) for d in doc]
    if isinstance(doc, dict):
        out = {}
        for k, v in doc.items():
            if k in ("password_hash",):
                continue
            out["id" if k == "_id" else k] = ser(v)
        return out
    if isinstance(doc, ObjectId):
        return str(doc)
    if isinstance(doc, datetime):
        if doc.tzinfo is None:
            doc = doc.replace(tzinfo=timezone.utc)
        return doc.isoformat()
    return doc


def aware(dt):
    if dt and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def hash_password(p: str) -> str:
    return _ph.hash(p)


def verify_password(p: str, h: str) -> bool:
    try:
        return _ph.verify(h, p)
    except (VerifyMismatchError, InvalidHashError, Exception):
        return False


def _secret():
    return os.environ["JWT_SECRET"]


def make_token(user_id: str, kind: str, ver: int = 0) -> str:
    exp = now() + (timedelta(minutes=ACCESS_MIN) if kind == "access" else timedelta(days=REFRESH_DAYS))
    return jwt.encode({"sub": user_id, "type": kind, "ver": ver, "exp": exp}, _secret(), algorithm=JWT_ALG)


def set_auth_cookies(resp: Response, user: dict):
    uid, ver = str(user["_id"]), user.get("token_version", 0)
    opts = dict(httponly=True, secure=True, samesite="lax", path="/")
    resp.set_cookie("access_token", make_token(uid, "access", ver), max_age=ACCESS_MIN * 60, **opts)
    resp.set_cookie("refresh_token", make_token(uid, "refresh", ver), max_age=REFRESH_DAYS * 86400, **opts)


def clear_auth_cookies(resp: Response):
    resp.delete_cookie("access_token", path="/")
    resp.delete_cookie("refresh_token", path="/")


def decode(token: str, kind: str) -> dict:
    try:
        p = jwt.decode(token, _secret(), algorithms=[JWT_ALG])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Invalid session")
    if p.get("type") != kind:
        raise HTTPException(401, "Invalid session")
    return p


async def optional_user(request: Request) -> Optional[dict]:
    token = request.cookies.get("access_token")
    if not token:
        h = request.headers.get("Authorization", "")
        token = h[7:] if h.startswith("Bearer ") else None
    if not token:
        return None
    p = decode(token, "access")
    user = await db.users.find_one({"_id": oid(p["sub"])})
    if not user or not user.get("active", True) or user.get("token_version", 0) != p.get("ver", 0):
        raise HTTPException(401, "Invalid session")
    return user


async def current_user(request: Request) -> dict:
    user = await optional_user(request)
    if not user:
        raise HTTPException(401, "Not authenticated")
    return user


def require_roles(*roles):
    async def dep(user: dict = Depends(current_user)):
        if user["role"] not in roles:
            raise HTTPException(403, "Forbidden")
        return user
    return dep


async def store_access(store_id: str, user: dict) -> dict:
    matches = await db.stores.find({"_id": oid(store_id)}).limit(1).to_list(1)
    if not matches:
        raise HTTPException(404, "Store not found")
    allowed = user["role"] == "super_admin"
    if not allowed and user["role"] == "store_admin":
        allowed = bool(await db.store_memberships.count_documents({"user_id": user["_id"], "store_id": matches[0]["_id"]}, limit=1))
    if not allowed:
        raise HTTPException(403, "You do not have access to this store")
    return matches[0]


def require_feature(store: dict, key: str):
    if not (store.get("features") or {}).get(key):
        raise HTTPException(403, f"Feature '{key}' is not enabled for this store")


def require_perm(store: dict, user: dict, perm: str):
    if user["role"] == "super_admin":
        return
    if not (store.get("owner_permissions") or {}).get(perm):
        raise HTTPException(403, f"Permission '{perm}' is not granted by Super Admin")


def store_is_live(store: dict) -> bool:
    if store.get("status") != "active":
        return False
    t = now()
    if store.get("start_date") and aware(store["start_date"]) > t:
        return False
    if store.get("expiry_date") and aware(store["expiry_date"]) < t:
        return False
    return True


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "unknown")


async def rate_limit(key: str, limit: int, window: int):
    bucket = int(now().timestamp() // window)
    k = f"{key}:{bucket}"
    doc = await db.rate_limits.find_one_and_update(
        {"_id": k}, {"$inc": {"n": 1}, "$setOnInsert": {"expires_at": now() + timedelta(seconds=window * 2)}},
        upsert=True, return_document=True)
    if doc["n"] > limit:
        raise HTTPException(429, "Too many requests. Please slow down and try again shortly.")


async def audit(user: Optional[dict], action: str, entity: str, entity_id=None, store_id=None, meta=None,
                request: Optional[Request] = None):
    await db.audit_logs.insert_one({
        "actor_id": user["_id"] if user else None, "actor_email": user["email"] if user else None,
        "action": action, "entity": entity, "entity_id": str(entity_id) if entity_id else None,
        "store_id": ObjectId(str(store_id)) if store_id else None, "meta": meta or {},
        "ip": client_ip(request) if request else None, "created_at": now()})


def normalize_text(t: str) -> str:
    t = unicodedata.normalize("NFKC", t or "").lower()
    t = re.sub(r"[^\w\s]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def text_hash(t: str) -> str:
    return hashlib.sha256(normalize_text(t).encode("utf-8")).hexdigest()


def slugify(s: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")
    return s[:60]


def add_months(dt: datetime, months: int) -> datetime:
    m = dt.month - 1 + months
    y, m = dt.year + m // 12, m % 12 + 1
    import calendar
    d = min(dt.day, calendar.monthrange(y, m)[1])
    return dt.replace(year=y, month=m, day=d)


async def get_settings() -> dict:
    s = await db.settings.find_one({"_id": "global"})
    return s or {"_id": "global", "cooldown_months": 6, "default_language": "en", "platform_name": "Amperaa Review"}


def page_args(page: int, size: int):
    page, size = max(page, 1), min(max(size, 1), 100)
    return (page - 1) * size, size
