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
from mongo_driver import create_client
from runtime_config import mongo_options
from deployment_config import validate_database_target

validate_database_target()
client = create_client(os.environ["MONGO_URL"], **mongo_options())
db = client[os.environ["DB_NAME"]]

JWT_ALG = "HS256"
ACCESS_MIN = 15
REFRESH_DAYS = 7
V3_FEATURES = ["ai_assist", "feedback", "offers", "campaigns", "bookings", "google_business", "favorites",
               "points", "widgets", "page_builder", "notifications", "ordering", "room_bookings"]
FEATURES = ["reviews", "review_voice_input", "qr_codes", "payment_qr", "menu_catalog", "social_links", "stamp_cards", "rewards",
            "customer_auth", "analytics", "custom_domain"] + V3_FEATURES
ACTIONS = ["view", "create", "edit", "delete", "publish", "unpublish", "import", "export", "share", "configure", "manage"]
MODULES = {"profile": None, "branding": None, "languages": None, "reviews": "reviews", "ai": "ai_assist",
           "menu": "menu_catalog", "catalogs": "menu_catalog", "homepage": None, "loyalty": "stamp_cards",
           "points": "points", "rewards": "rewards", "feedback": "feedback", "offers": "offers",
           "marketing": "campaigns", "qr": "qr_codes", "analytics": "analytics", "customers": None, "team": None,
           "subscription": None, "domains": "custom_domain", "notifications": "notifications", "sharing": None,
           "ordering_controls": "menu_catalog", "bookings": "bookings", "orders": "ordering", "room_bookings": "room_bookings", "business_profile": "google_business", "widgets": "widgets"}
LEGACY_PERM = {"profile": "edit_profile", "branding": "edit_branding", "menu": "manage_menu", "catalogs": "manage_menu",
               "loyalty": "manage_stamps", "rewards": "manage_stamps"}
STAFF_MODULES = {"loyalty", "points", "rewards", "feedback", "bookings", "offers", "customers", "orders", "room_bookings", "ordering_controls"}
DEFAULT_FEATURES = {f: f in ("reviews", "qr_codes", "social_links", "analytics") for f in FEATURES}
OWNER_PERMS = ["edit_profile", "edit_branding", "edit_social", "manage_menu", "manage_stamps"]
DEFAULT_OWNER_PERMS = {p: True for p in OWNER_PERMS}
_ph = PasswordHasher()


def normalize_phone(value: str, allow_empty=False) -> str:
    value = (value or "").strip()
    if not value and allow_empty:
        return ""
    digits = re.sub(r"\D", "", value)
    if not re.fullmatch(r"\+?[0-9() .-]+", value) or not 6 <= len(digits) <= 20:
        raise ValueError("Enter a valid phone number with 6 to 20 digits")
    return digits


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


def make_token(user_id: str, kind: str, ver: int = 0, family: str = None) -> str:
    exp = now() + (timedelta(minutes=ACCESS_MIN) if kind == "access" else timedelta(days=REFRESH_DAYS))
    return jwt.encode({"sub": user_id, "type": kind, "ver": ver, "exp": exp, **({"sid": family} if family else {})}, _secret(), algorithm=JWT_ALG)


async def set_auth_cookies(resp: Response, user: dict, refresh_token=None, family=None):
    from auth_sessions import create_refresh
    from runtime_config import production
    if refresh_token is None:
        refresh_token, family = await create_refresh(user)
    uid, ver = str(user["_id"]), user.get("token_version", 0)
    opts = dict(httponly=True, secure=production() or os.environ.get("AUTH_COOKIE_SECURE", "true").lower() != "false", samesite="lax", path="/")
    resp.set_cookie("access_token", make_token(uid, "access", ver, family), max_age=ACCESS_MIN * 60, **opts)
    remaining = max(0, int(decode(refresh_token, "refresh")["exp"] - now().timestamp()))
    resp.set_cookie("refresh_token", refresh_token, max_age=remaining, **opts)


def clear_auth_cookies(resp: Response):
    resp.delete_cookie("access_token", path="/")
    resp.delete_cookie("refresh_token", path="/")


def decode(token: str, kind: str) -> dict:
    try:
        p = jwt.decode(token, _secret(), algorithms=[JWT_ALG], options={"require": ["exp", "sub", "type", "ver"]})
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
    if p.get("sid") and not await db.auth_sessions.find_one({"_id": p["sid"], "user_id": user["_id"], "revoked": False, "expires_at": {"$gt": now()}}, {"_id": 1}):
        raise HTTPException(401, "Session revoked")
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
    from security_policy import trusted_client_ip
    return trusted_client_ip(request)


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


def sub_state(store: dict) -> str:
    s = store.get("subscription") or {}
    st = s.get("status") or "legacy"
    if st in ("active", "trial") and s.get("ends_at"):
        end = aware(s["ends_at"])
        if end < now():
            return "grace" if end + timedelta(days=int(s.get("grace_days", 7))) > now() else "expired"
    return st


async def member_role(store: dict, user: dict) -> str:
    if user["role"] == "super_admin":
        return "super_admin"
    m = await db.store_memberships.find_one({"user_id": user["_id"], "store_id": store["_id"]})
    return (m or {}).get("role") or "owner"


def perm_allowed(store: dict, role: str, module: str, action: str) -> tuple:
    if role == "super_admin":
        return True, None
    if module not in MODULES or action not in ACTIONS:
        return False, "Unknown permission"
    if role == "staff" and module not in STAFF_MODULES:
        return False, "Staff members cannot access this module"
    feat = MODULES.get(module)
    if feat and not (store.get("features") or {}).get(feat):
        return False, f"The '{module}' module is not enabled for this store"
    group = ("profile", "branding") if module in ("profile", "branding") else (module,)
    locks = [(store.get("action_permissions") or {}).get(key, {}) for key in group]
    if any(lock.get("view") is False for lock in locks):
        return False, f"Super Admin has locked 'view' for {module}"
    if any(lock.get(action) is False for lock in locks):
        return False, f"Super Admin has locked '{action}' for {module}"
    if action != "view":
        if sub_state(store) == "expired":
            return False, "Subscription expired — the console is read-only until renewal"
        legacy = LEGACY_PERM.get(module)
        if legacy and not (store.get("owner_permissions") or {}).get(legacy, True):
            return False, f"Permission '{legacy}' is not granted by Super Admin"
        if role == "staff" and module not in STAFF_MODULES:
            return False, "Staff members cannot change this module"
    return True, None


async def authorize(store_id: str, user: dict, module: str, action: str = "view") -> dict:
    store = await store_access(store_id, user)
    role = await member_role(store, user)
    ok, why = perm_allowed(store, role, module, action)
    if not ok:
        raise HTTPException(403, why)
    if role == "staff" and module in ("orders", "room_bookings", "customers", "ordering_controls"):
        membership = await db.store_memberships.find_one({"store_id": store["_id"], "user_id": user["_id"]})
        if not (membership or {}).get("service_permissions", {}).get(f"customers_{action}" if module == "customers" else module, False):
            raise HTTPException(403, "This service permission has not been assigned to you")
    return store


async def effective_perms(store: dict, user: dict) -> dict:
    role = await member_role(store, user)
    perms = {m: {a: perm_allowed(store, role, m, a)[0] for a in ACTIONS} for m in MODULES}
    if role == "staff":
        membership = await db.store_memberships.find_one({"store_id": store["_id"], "user_id": user["_id"]})
        for action in ACTIONS:
            if not (membership or {}).get("service_permissions", {}).get(f"customers_{action}", False):
                perms["customers"][action] = False
        for module in ("orders", "room_bookings", "ordering_controls"):
            if not (membership or {}).get("service_permissions", {}).get(module, False):
                perms[module] = {a: False for a in ACTIONS}
    return {"role": role, "subscription": sub_state(store), "perms": perms}


def rand_code(n=8) -> str:
    import secrets
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(n))


def page_args(page: int, size: int):
    page, size = max(page, 1), min(max(size, 1), 100)
    return (page - 1) * size, size
