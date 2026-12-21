from mongo_driver import aggregate_cursor
from store_codes import store_conflict_message
from table_pagination import table_find, table_window
from item_services import item_service_kind
import re
from datetime import timedelta, datetime, date, time as dtime
from zoneinfo import ZoneInfo
from typing import Optional, List
from urllib.parse import urlparse
from fastapi import APIRouter, Request, Depends, HTTPException
from pydantic import BaseModel, Field, StrictInt, field_validator
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from core import (db, now, ser, oid, current_user, require_roles, store_access, require_feature, require_perm,
                  audit, FEATURES, OWNER_PERMS, slugify, aware, authorize)

router = APIRouter(prefix="/api/stores/{store_id}")
staff = require_roles("super_admin", "store_admin")

PROFILE = ["name", "description", "welcome_message", "email", "phone", "whatsapp", "website", "address",
           "maps_url", "map_embed_url", "hours", "google_review_url", "booking_whatsapp_enabled", "booking_whatsapp_message", "primary_action", "primary_action_label", "primary_action_message"]
PAYMENT_FIELDS = ("payment_qr_url", "payment_upi_id")
BRANDING = ["logo_url", "favicon_url", "cover_url", "information_poster_url", "gallery", "primary_color",
            "secondary_color", *PAYMENT_FIELDS]
SOCIAL = ["social_links"]
SUPER_ONLY = ["store_code", "slug", "industry", "features", "owner_permissions", "status", "start_date", "expiry_date",
              "default_language", "catalog_label", "currency", "enabled_languages", "show_amperaa_branding", "timezone", "information_home"]
LANGS = {"en", "hi", "gu"}
URL_RE = re.compile(r"^https?://[^\s]+$")
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class Social(BaseModel):
    platform: str = Field(max_length=30)
    url: str = Field(max_length=500)


class StoreIn(BaseModel):
    store_code: Optional[StrictInt] = Field(default=None, ge=1001, le=9999)
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    slug: Optional[str] = Field(default=None, max_length=60)
    industry: Optional[str] = Field(default=None, max_length=60)
    description: Optional[str] = Field(default=None, max_length=1000)
    welcome_message: Optional[str] = Field(default=None, max_length=300)
    email: Optional[str] = Field(default=None, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=30)
    whatsapp: Optional[str] = Field(default=None, max_length=30)
    primary_action: Optional[str] = Field(default=None, pattern="^(appointment|call|message)$")
    primary_action_label: Optional[str] = Field(default=None, max_length=100)
    primary_action_message: Optional[str] = Field(default=None, max_length=2000)
    booking_whatsapp_enabled: Optional[bool] = None
    booking_whatsapp_message: Optional[str] = Field(default=None, max_length=2000)
    website: Optional[str] = Field(default=None, max_length=300)
    address: Optional[str] = Field(default=None, max_length=300)
    maps_url: Optional[str] = Field(default=None, max_length=600)
    map_embed_url: Optional[str] = Field(default=None, max_length=4096)
    information_home: Optional[bool] = None
    hours: Optional[str] = Field(default=None, max_length=300)
    google_review_url: Optional[str] = Field(default=None, max_length=600)
    logo_url: Optional[str] = Field(default=None, max_length=600)
    favicon_url: Optional[str] = Field(default=None, max_length=600)
    cover_url: Optional[str] = Field(default=None, max_length=600)
    information_poster_url: Optional[str] = Field(default=None, max_length=600)
    payment_qr_url: Optional[str] = Field(default=None, max_length=600)
    payment_upi_id: Optional[str] = Field(default=None, max_length=100)
    gallery: Optional[List[str]] = Field(default=None, max_length=20)
    primary_color: Optional[str] = None
    secondary_color: Optional[str] = None
    social_links: Optional[List[Social]] = Field(default=None, max_length=15)
    features: Optional[dict] = None
    owner_permissions: Optional[dict] = None
    status: Optional[str] = None
    start_date: Optional[datetime] = None
    expiry_date: Optional[datetime] = None
    default_language: Optional[str] = Field(default=None, max_length=10)
    catalog_label: Optional[str] = Field(default=None, max_length=30)
    currency: Optional[str] = Field(default=None, max_length=5)
    enabled_languages: Optional[List[str]] = Field(default=None, max_length=3)
    show_amperaa_branding: Optional[bool] = None
    timezone: Optional[str] = Field(default=None, max_length=50)

    @field_validator("website", "maps_url", "google_review_url", "logo_url", "favicon_url", "cover_url", "information_poster_url")
    @classmethod
    def _url(cls, v):
        if v and not URL_RE.match(v):
            raise ValueError("Must be a valid http(s) URL")
        return v

    @field_validator("payment_qr_url")
    @classmethod
    def _payment_qr_url(cls, value):
        if value is None:
            return None
        url = value.strip()
        if not url:
            return None
        parsed = urlparse(url)
        if (not URL_RE.fullmatch(url) or parsed.scheme != "https" or not parsed.hostname
                or parsed.username is not None or "\\" in url or any(ord(char) < 32 for char in url)):
            raise ValueError("Enter a direct HTTPS link to the payment QR image")
        return url

    @field_validator("payment_upi_id")
    @classmethod
    def _payment_upi_id(cls, value):
        upi_id = value.strip() if value else ""
        if upi_id and not re.fullmatch(r"[A-Za-z0-9._-]+@[A-Za-z0-9.-]+", upi_id):
            raise ValueError("Enter a UPI ID in the format name@bank")
        return upi_id or None

    @field_validator("map_embed_url")
    @classmethod
    def _map_embed(cls, v):
        if v:
            parsed = urlparse(v)
            if (parsed.scheme != "https" or parsed.netloc not in ("www.google.com", "maps.google.com")
                    or not (parsed.path == "/maps/embed" or parsed.path.startswith("/maps/embed/"))):
                raise ValueError("Use the https://www.google.com/maps/embed URL from Google Maps Share > Embed a map")
        return v

    @field_validator("primary_color", "secondary_color")
    @classmethod
    def _hex(cls, v):
        if v and not HEX_RE.match(v):
            raise ValueError("Color must be a hex value like #2563EB")
        return v

    @field_validator("status")
    @classmethod
    def _status(cls, v):
        if v and v not in ("active", "suspended"):
            raise ValueError("Invalid status")
        return v


def clean_store_update(body: StoreIn, user: dict, store: Optional[dict]) -> dict:
    data = body.model_dump(exclude_unset=True)
    if "social_links" in data and data["social_links"] is not None:
        for s in data["social_links"]:
            if not URL_RE.match(s["url"]):
                raise HTTPException(422, f"Invalid URL for {s['platform']}")
    if "gallery" in data and data["gallery"]:
        if any(not URL_RE.match(g) for g in data["gallery"]):
            raise HTTPException(422, "Gallery entries must be http(s) URLs")
    if "slug" in data and data["slug"] is not None:
        data["slug"] = slugify(data["slug"])
        if len(data["slug"]) < 3:
            raise HTTPException(422, "Slug must be at least 3 characters")
    if "features" in data and data["features"] is not None:
        data["features"] = {k: bool(data["features"].get(k, False)) for k in FEATURES}
    if "owner_permissions" in data and data["owner_permissions"] is not None:
        data["owner_permissions"] = {k: bool(data["owner_permissions"].get(k, False)) for k in OWNER_PERMS}
    if data.get("enabled_languages") is not None:
        langs = [l for l in dict.fromkeys(data["enabled_languages"]) if l in LANGS]
        if not langs:
            raise HTTPException(422, "Enable at least one language: en, hi or gu")
        data["enabled_languages"] = langs
        if data.get("default_language") and data["default_language"] not in langs:
            raise HTTPException(422, "Default language must be one of the enabled languages")
    if data.get("timezone"):
        try:
            ZoneInfo(data["timezone"])
        except Exception:
            raise HTTPException(422, "Unknown timezone")
    if user["role"] != "super_admin":
        groups = [(PROFILE, "edit_profile"), (BRANDING, "edit_branding"), (SOCIAL, "edit_social")]
        for k in data:
            if k in SUPER_ONLY:
                raise HTTPException(403, f"Only Super Admin can change '{k}'")
            for fields, perm in groups:
                if k in fields:
                    require_perm(store, user, perm)
        if "social_links" in data:
            require_feature(store, "social_links")
        if any(field in data for field in PAYMENT_FIELDS):
            require_feature(store, "payment_qr")
    if store is not None and "store_code" in data and data["store_code"] is None:
        raise HTTPException(422, "Store code cannot be cleared")
    if data.get("booking_whatsapp_enabled", (store or {}).get("booking_whatsapp_enabled")):
        number = re.sub(r"\D", "", data.get("whatsapp", (store or {}).get("whatsapp")) or "")
        if not 7 <= len(number) <= 15:
            raise HTTPException(422, "Enter a WhatsApp number with country code before enabling appointment booking")
    action = data.get("primary_action", (store or {}).get("primary_action"))
    if action in ("call", "message"):
        field = "phone" if action == "call" else "whatsapp"
        number = re.sub(r"\D", "", data.get(field, (store or {}).get(field)) or "")
        if not 7 <= len(number) <= 15:
            raise HTTPException(422, f"Enter a valid {field} number for this button action")
    return data


@router.get("")
async def get_store(store_id: str, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    out = ser(store)
    out["domains"] = ser(await db.store_domains.find({"store_id": store["_id"]}).to_list(20))
    if user["role"] == "super_admin":
        ms = await db.store_memberships.find({"store_id": store["_id"]}).to_list(50)
        owners = await db.users.find({"_id": {"$in": [m["user_id"] for m in ms]}}, {"password_hash": 0}).to_list(50)
        out["owners"] = ser(owners)
    return out


@router.patch("")
async def update_store(store_id: str, body: StoreIn, request: Request, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    fields = body.model_fields_set
    # Keep existing permission keys; authorize every group before any write.
    if fields.intersection(PROFILE + SOCIAL):
        await authorize(store_id, user, "profile", "edit")
    if fields.intersection(BRANDING):
        await authorize(store_id, user, "branding", "edit")
    data = clean_store_update(body, user, store)
    if not data:
        return ser(store)
    query = {"_id": store["_id"]}
    if fields.intersection(PAYMENT_FIELDS) and user["role"] != "super_admin":
        query["features.payment_qr"] = True
    data["updated_at"] = now()
    try:
        updated = await db.stores.find_one_and_update(query, {"$set": data}, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError as error:
        raise HTTPException(409, store_conflict_message(error))
    if updated is None:
        raise HTTPException(403, "This store setting is no longer available")
    await audit(user, "store.update", "store", store["_id"], store["_id"], {"fields": list(data.keys())}, request)
    return ser(updated)


# ---------- analytics ----------

@router.get("/analytics")
async def analytics(store_id: str, days: int = 30, start: Optional[str] = None, end: Optional[str] = None,
                    user: dict = Depends(staff)):
    store = await authorize(store_id, user, "analytics")
    if user["role"] != "super_admin":
        require_feature(store, "analytics")
    return await build_analytics({"store_id": store["_id"]}, days, start, end,
                                 store.get("start_date") or store.get("created_at"), store.get("expiry_date"),
                                 store.get("timezone") or "Asia/Kolkata")


async def build_analytics(match: dict, days: int, start: Optional[str] = None, end: Optional[str] = None,
                          lo=None, hi=None, tz: str = "Asia/Kolkata") -> dict:
    z = ZoneInfo(tz)
    today = now().astimezone(z).date()
    hi_d = min(aware(hi).astimezone(z).date(), today) if hi else today
    lo_d = min(aware(lo).astimezone(z).date(), hi_d) if lo else None
    if start or end:
        try:
            e = date.fromisoformat(end) if end else hi_d
            s = date.fromisoformat(start) if start else (lo_d or e - timedelta(days=89))
        except ValueError:
            raise HTTPException(422, "Dates must be in YYYY-MM-DD format")
        if (lo_d and s < lo_d) or e > hi_d or s > e:
            raise HTTPException(422, f"Date range must be between {lo_d or 'the start'} and {hi_d}")
        if (e - s).days > 366:
            raise HTTPException(422, "Date range cannot exceed 366 days")
    else:
        e = hi_d
        s = e - timedelta(days=min(max(days, 1), 365) - 1)
        if lo_d and s < lo_d:
            s = lo_d
    since = datetime.combine(s, dtime.min, z)
    until = datetime.combine(e + timedelta(days=1), dtime.min, z)
    m = {**match, "created_at": {"$gte": since, "$lt": until}}
    pipe = [{"$match": m}, {"$facet": {
        "totals": [{"$group": {"_id": "$type", "n": {"$sum": 1}}}],
        "daily": [{"$group": {"_id": {"d": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": tz}}, "t": "$type"}, "n": {"$sum": 1}}}],
        "ratings": [{"$match": {"type": "rating_select"}}, {"$group": {"_id": "$rating", "n": {"$sum": 1}}}],
    }}]
    r = (await (await aggregate_cursor(db.analytics_events, pipe)).to_list(1))[0]
    totals = {x["_id"]: x["n"] for x in r["totals"]}
    by_day = {}
    for x in r["daily"]:
        by_day.setdefault(x["_id"]["d"], {})[x["_id"]["t"]] = x["n"]
    series = []
    for i in range((e - s).days + 1):
        d = (s + timedelta(days=i)).isoformat()
        row = by_day.get(d, {})
        series.append({"date": d[5:], "page_view": row.get("page_view", 0), "qr_visit": row.get("qr_visit", 0),
                       "suggestion_copy": row.get("suggestion_copy", 0), "google_open": row.get("google_open", 0),
                       "rating_select": row.get("rating_select", 0)})
    ratings = [{"rating": f"{i}★", "n": next((x["n"] for x in r["ratings"] if x["_id"] == i), 0)} for i in range(1, 6)]
    return {"totals": totals, "series": series, "ratings": ratings, "days": (e - s).days + 1,
            "range": {"start": s.isoformat(), "end": e.isoformat(), "min": lo_d.isoformat() if lo_d else None, "max": hi_d.isoformat()}}


# ---------- reviews (read-only for store) ----------

@router.get("/reviews")
async def store_reviews(store_id: str, rating: Optional[int] = None, page: int = 1, size: int = 25, usage_page: int = 1, usage_size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "reviews")
    from routes_public import template_scope
    from review_cooldowns import cooldown_lookup
    match = {**template_scope(store)}
    if rating:
        match["rating"] = rating
    skip, size = table_window(page, size)
    pipe = [{"$match": match}, {"$sort": {"rating": -1, "created_at": -1, "_id": -1}},
            {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": skip}, {"$limit": size},
                        cooldown_lookup(store["_id"]),
                        {"$project": {"text": 1, "rating": 1, "language": 1, "tags": 1, "active": 1, "is_global": 1,
                                      "next_eligible_at": {"$arrayElemAt": ["$u.cooldown_expires_at", 0]}}}]}}]
    r = (await (await aggregate_cursor(db.review_templates, pipe)).to_list(1))[0]
    events, _ = await table_find(db.review_usage_events, {"store_id": store["_id"]}, [("copied_at", -1)], usage_page, usage_size)
    tids = list({e["template_id"] for e in events})
    texts = {t["_id"]: t["text"] for t in await db.review_templates.find({"_id": {"$in": tids}}, {"text": 1}).to_list(len(tids) or 1)}
    usage = [{**ser(e), "text": texts.get(e["template_id"], "")} for e in events]
    return {"templates": ser(r["items"]), "total": r["total"][0]["n"] if r["total"] else 0, "usage": usage,
            "usage_count": await db.review_usage_events.count_documents({"store_id": store["_id"]})}


# ---------- menu / catalog ----------

class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    sort: int = 0
    active: bool = True
    catalog_id: Optional[str] = None
    parent_id: Optional[str] = None
    translations: dict = Field(default_factory=dict)


class ImageIn(BaseModel):
    url: str = Field(max_length=600)
    alt: Optional[str] = Field(default="", max_length=120)


class VariantIn(BaseModel):
    name: str = Field(max_length=60)
    price: Optional[float] = Field(default=None, ge=0)


class ItemIn(BaseModel):
    category_id: Optional[str] = None
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default="", max_length=600)
    price: Optional[float] = Field(default=None, ge=0)
    image_url: Optional[str] = Field(default=None, max_length=600)
    available: bool = True
    active: bool = True
    sort: int = 0
    tags: List[str] = Field(default_factory=list, max_length=10)
    catalog_id: Optional[str] = None
    images: List[ImageIn] = Field(default_factory=list, max_length=12)
    short_description: Optional[str] = Field(default="", max_length=160)
    ingredients: Optional[str] = Field(default="", max_length=600)
    allergens: List[str] = Field(default_factory=list, max_length=15)
    variants: List[VariantIn] = Field(default_factory=list, max_length=20)
    sizes: List[str] = Field(default_factory=list, max_length=20)
    colors: List[str] = Field(default_factory=list, max_length=20)
    discount_price: Optional[float] = Field(default=None, ge=0)
    featured: bool = False
    bestseller: bool = False
    duration: Optional[str] = Field(default="", max_length=40)
    service_kind: str = Field(default="menu", pattern="^(menu|room|display)$")
    max_guests: int = Field(default=2, ge=1, le=30)
    translations: dict = Field(default_factory=dict)

    @field_validator("image_url")
    @classmethod
    def _url(cls, v):
        if v and not (URL_RE.match(v) or v.startswith("/api/media/file/")):
            raise ValueError("Must be a valid http(s) URL or uploaded file")
        return v


async def menu_store(store_id, user, action="edit"):
    store = await authorize(store_id, user, "menu", action)
    require_feature(store, "menu_catalog")
    require_perm(store, user, "manage_menu")
    return store


@router.get("/menu")
async def get_menu(store_id: str, page: int | None = None, size: int = 20, category: str = "", user: dict = Depends(staff)):
    store = await authorize(store_id, user, "menu")
    require_feature(store, "menu_catalog")
    cats = await db.menu_categories.find({"store_id": store["_id"]}).sort("sort", 1).to_list(200)
    scope = {"store_id": store["_id"]}
    if category:
        scope["category_id"] = None if category == "none" else oid(category)
    items, total = await table_find(db.menu_items, scope, [("category_id", 1), ("sort", 1)], page, size, 1000)
    for item in items:
        item["service_kind"] = item_service_kind(item)
    return {"categories": ser(cats), "items": ser(items), "total": total}


@router.post("/menu/categories")
async def add_category(store_id: str, body: CategoryIn, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user, "create")
    doc = {**body.model_dump(), "store_id": store["_id"], "created_at": now()}
    doc["catalog_id"] = oid(doc["catalog_id"]) if doc.get("catalog_id") else None
    doc["parent_id"] = oid(doc["parent_id"]) if doc.get("parent_id") else None
    doc["_id"] = (await db.menu_categories.insert_one(doc)).inserted_id
    await audit(user, "menu.category.create", "menu_category", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.patch("/menu/categories/{cid}")
async def edit_category(store_id: str, cid: str, body: CategoryIn, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user)
    upd = body.model_dump()
    upd["catalog_id"] = oid(upd["catalog_id"]) if upd.get("catalog_id") else None
    upd["parent_id"] = oid(upd["parent_id"]) if upd.get("parent_id") else None
    r = await db.menu_categories.find_one_and_update({"_id": oid(cid), "store_id": store["_id"]},
                                                    {"$set": upd}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Category not found")
    await audit(user, "menu.category.update", "menu_category", cid, store["_id"], request=request)
    return ser(r)


@router.delete("/menu/categories/{cid}")
async def del_category(store_id: str, cid: str, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user, "delete")
    r = await db.menu_categories.delete_one({"_id": oid(cid), "store_id": store["_id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Category not found")
    await db.menu_items.update_many({"store_id": store["_id"], "category_id": oid(cid)}, {"$set": {"category_id": None}})
    await audit(user, "menu.category.delete", "menu_category", cid, store["_id"], request=request)
    return {"ok": True}


async def _item_doc(store, body: ItemIn, partial=False, current=None):
    d = body.model_dump(exclude_unset=partial)
    if d.get("category_id"):
        c = await db.menu_categories.find_one({"_id": oid(d["category_id"]), "store_id": store["_id"]})
        if not c:
            raise HTTPException(400, "Category does not belong to this store")
        d["category_id"] = c["_id"]
        if not d.get("catalog_id") and c.get("catalog_id"):
            d["catalog_id"] = str(c["catalog_id"])
    if d.get("catalog_id"):
        cat = await db.catalogs.find_one({"_id": oid(d["catalog_id"]), "store_id": store["_id"]})
        if not cat:
            raise HTTPException(400, "Catalog does not belong to this store")
        d["catalog_id"] = cat["_id"]
    for im in d.get("images") or []:
        if not (URL_RE.match(im["url"]) or im["url"].startswith("/api/media/file/")):
            raise HTTPException(422, "Image URLs must be http(s) links or uploaded files")
    if "translations" in d:
        d["translations"] = {k: {f: str(v)[:600] for f, v in (val or {}).items() if f in ("name", "description", "short_description")}
                             for k, val in d["translations"].items() if k in LANGS}
    if "images" in body.model_fields_set:
        # The gallery editor owns the cover, including explicitly clearing it.
        d["image_url"] = d["images"][0]["url"] if d["images"] else None
    elif "image_url" in body.model_fields_set:
        # The single-image editor replaces only the cover, preserving other photos.
        images = list((current or {}).get("images") or [])
        cover = d.get("image_url")
        if cover:
            if not images or images[0].get("url") != cover:
                images = [{"url": cover}, *images[1:]]
        else:
            images = images[1:]
        d["images"] = images
        d["image_url"] = images[0]["url"] if images else None
    return d


@router.post("/menu/items")
async def add_item(store_id: str, body: ItemIn, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user, "create")
    doc = {**await _item_doc(store, body), "store_id": store["_id"], "created_at": now()}
    doc["_id"] = (await db.menu_items.insert_one(doc)).inserted_id
    await audit(user, "menu.item.create", "menu_item", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.patch("/menu/items/{iid}")
async def edit_item(store_id: str, iid: str, body: ItemIn, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user)
    scope = {"_id": oid(iid), "store_id": store["_id"]}
    current = None
    if "image_url" in body.model_fields_set and "images" not in body.model_fields_set:
        current = await db.menu_items.find_one(dict(scope))
        if not current:
            raise HTTPException(404, "Item not found")
        # Do not overwrite a gallery edited concurrently after this read.
        scope["images"] = current.get("images", {"$exists": False})
    r = await db.menu_items.find_one_and_update(scope,
                                               {"$set": await _item_doc(store, body, partial=True, current=current)}, return_document=ReturnDocument.AFTER)
    if not r:
        if current:
            raise HTTPException(409, "Item images changed. Reopen the item and try again.")
        raise HTTPException(404, "Item not found")
    await audit(user, "menu.item.update", "menu_item", iid, store["_id"], request=request)
    return ser(r)


@router.delete("/menu/items/{iid}")
async def del_item(store_id: str, iid: str, request: Request, user: dict = Depends(staff)):
    store = await menu_store(store_id, user, "delete")
    r = await db.menu_items.delete_one({"_id": oid(iid), "store_id": store["_id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Item not found")
    await audit(user, "menu.item.delete", "menu_item", iid, store["_id"], request=request)
    return {"ok": True}


# ---------- stamps & rewards ----------

class ProgramIn(BaseModel):
    target: int = Field(ge=1, le=50)
    reward_description: str = Field(min_length=2, max_length=200)
    conditions: Optional[str] = Field(default="", max_length=500)
    expiry_days: Optional[int] = Field(default=None, ge=1, le=3650)
    active_from: Optional[datetime] = None
    active_to: Optional[datetime] = None
    active: bool = True


class ActionIn(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=64)
    note: Optional[str] = Field(default="", max_length=200)


async def stamp_mgr(store_id, user, action="manage"):
    store = await authorize(store_id, user, "loyalty", action)
    require_feature(store, "stamp_cards")
    require_perm(store, user, "manage_stamps")
    return store


@router.get("/stamps")
async def stamps_overview(store_id: str, status: Optional[str] = None, requests_page: int | None = None, requests_size: int = 20, cards_page: int | None = None, cards_size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "loyalty")
    require_feature(store, "stamp_cards")
    q = {"store_id": store["_id"]}
    if status:
        q["status"] = status
    program = await db.stamp_programs.find_one({"store_id": store["_id"]})
    reqs, requests_total = await table_find(db.stamp_requests, q, [("requested_at", -1)], requests_page, requests_size, 200)
    cards, cards_total = await table_find(db.stamp_cards, {"store_id": store["_id"]}, [("updated_at", -1)], cards_page, cards_size, 300)
    txns = await db.stamp_transactions.find({"store_id": store["_id"]}).sort("created_at", -1).limit(50).to_list(50)
    return {"program": ser(program), "requests": ser(reqs), "requests_total": requests_total, "cards_total": cards_total, "cards": ser(cards), "transactions": ser(txns)}


@router.put("/stamps/program")
async def save_program(store_id: str, body: ProgramIn, request: Request, user: dict = Depends(staff)):
    store = await stamp_mgr(store_id, user, "configure")
    doc = await db.stamp_programs.find_one_and_update(
        {"store_id": store["_id"]}, {"$set": {**body.model_dump(), "updated_at": now()}},
        upsert=True, return_document=ReturnDocument.AFTER)
    await audit(user, "stamps.program.save", "stamp_program", doc["_id"], store["_id"], body.model_dump(mode="json"), request)
    return ser(doc)


@router.post("/stamps/requests/{rid}/{decision}")
async def decide(store_id: str, rid: str, decision: str, request: Request, user: dict = Depends(staff)):
    if decision not in ("approve", "reject"):
        raise HTTPException(404, "Not found")
    store = await stamp_mgr(store_id, user)
    status = "approved" if decision == "approve" else "rejected"
    req = await db.stamp_requests.find_one_and_update(
        {"_id": oid(rid), "store_id": store["_id"], "status": "pending"},
        {"$set": {"status": status, "decided_at": now(), "decided_by": user["_id"]}}, return_document=ReturnDocument.AFTER)
    if not req:
        raise HTTPException(409, "Request was already processed")
    if status == "approved":
        program = await db.stamp_programs.find_one({"store_id": store["_id"]}) or {}
        exp = now() + timedelta(days=program["expiry_days"]) if program.get("expiry_days") else None
        await db.stamp_cards.update_one(
            {"store_id": store["_id"], "customer_id": req["customer_id"]},
            {"$setOnInsert": {"stamps": 0, "target": program.get("target", 10), "cycle": 1, "status": "active",
                              "customer_email": req.get("customer_email"), "customer_name": req.get("customer_name"),
                              "reward_description": program.get("reward_description"), "expires_at": exp,
                              "created_at": now(), "updated_at": now()}}, upsert=True)
    await audit(user, f"stamps.request.{decision}", "stamp_request", rid, store["_id"], request=request)
    return ser(req)


async def _txn(store, card, user, kind, key, note, extra=None):
    try:
        await db.stamp_transactions.insert_one({"store_id": store["_id"], "card_id": card["_id"],
                                                "customer_id": card["customer_id"], "type": kind, "by": user["_id"],
                                                "by_email": user["email"], "idempotency_key": key, "note": note,
                                                "cycle": card.get("cycle"), "created_at": now(), **(extra or {})})
        return True
    except DuplicateKeyError:
        return False


@router.post("/stamps/cards/{card_id}/stamp")
async def grant_stamp(store_id: str, card_id: str, body: ActionIn, request: Request, user: dict = Depends(staff)):
    store = await stamp_mgr(store_id, user)
    card = await db.stamp_cards.find_one({"_id": oid(card_id), "store_id": store["_id"]})
    if not card:
        raise HTTPException(404, "Card not found")
    if card["customer_id"] == user["_id"]:
        raise HTTPException(403, "You cannot award stamps to yourself")
    if card.get("expires_at") and aware(card["expires_at"]) < now():
        raise HTTPException(400, "This stamp card has expired")
    if await db.stamp_transactions.find_one({"idempotency_key": body.idempotency_key}):
        raise HTTPException(409, "Duplicate transaction ignored")
    updated = await db.stamp_cards.find_one_and_update(
        {"_id": card["_id"], "status": "active", "$expr": {"$lt": ["$stamps", "$target"]}},
        {"$inc": {"stamps": 1}, "$set": {"updated_at": now()}}, return_document=ReturnDocument.AFTER)
    if not updated:
        raise HTTPException(409, "Card is full or reward is pending redemption")
    if not await _txn(store, updated, user, "stamp", body.idempotency_key, body.note, {"stamps_after": updated["stamps"]}):
        await db.stamp_cards.update_one({"_id": card["_id"]}, {"$inc": {"stamps": -1}})
        raise HTTPException(409, "Duplicate transaction ignored")
    if updated["stamps"] >= updated["target"]:
        updated = await db.stamp_cards.find_one_and_update({"_id": card["_id"]}, {"$set": {"status": "reward_ready"}},
                                                           return_document=ReturnDocument.AFTER)
    await audit(user, "stamps.grant", "stamp_card", card_id, store["_id"], request=request)
    return ser(updated)


@router.post("/stamps/cards/{card_id}/redeem")
async def redeem(store_id: str, card_id: str, body: ActionIn, request: Request, user: dict = Depends(staff)):
    store = await stamp_mgr(store_id, user)
    await authorize(store_id, user, "rewards", "manage")
    require_feature(store, "rewards")
    card = await db.stamp_cards.find_one({"_id": oid(card_id), "store_id": store["_id"]})
    if not card:
        raise HTTPException(404, "Card not found")
    if card["customer_id"] == user["_id"]:
        raise HTTPException(403, "You cannot redeem your own reward")
    if card.get("expires_at") and aware(card["expires_at"]) < now():
        raise HTTPException(400, "This stamp card has expired")
    try:
        await db.reward_redemptions.insert_one({"store_id": store["_id"], "card_id": card["_id"], "cycle": card.get("cycle", 1),
                                                "customer_id": card["customer_id"], "reward": card.get("reward_description"),
                                                "by": user["_id"], "created_at": now()})
    except DuplicateKeyError:
        raise HTTPException(409, "This reward has already been redeemed")
    updated = await db.stamp_cards.find_one_and_update(
        {"_id": card["_id"], "status": "reward_ready", "cycle": card.get("cycle", 1)},
        {"$set": {"status": "active", "stamps": 0, "updated_at": now(), "claim_requested_at": None},
         "$inc": {"cycle": 1, "rewards_redeemed": 1}}, return_document=ReturnDocument.AFTER)
    if not updated:
        await db.reward_redemptions.delete_one({"card_id": card["_id"], "cycle": card.get("cycle", 1)})
        raise HTTPException(409, "No reward is ready on this card")
    await _txn(store, card, user, "redeem", body.idempotency_key, body.note)
    await audit(user, "rewards.redeem", "stamp_card", card_id, store["_id"], request=request)
    return ser(updated)
