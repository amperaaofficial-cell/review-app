import asyncio
import time
from typing import Optional, List
from fastapi import APIRouter, Request, Response, HTTPException, Depends
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from core import (db, now, ser, oid, store_is_live, rate_limit, client_ip, get_settings, add_months,
                  current_user, aware)

router = APIRouter(prefix="/api/public")

_store_cache = {}  # slug -> (expiry_monotonic, payload_dict)


def get_cached_store(slug: str):
    item = _store_cache.get(slug)
    if item:
        exp, payload = item
        if time.monotonic() < exp:
            return payload
        del _store_cache[slug]
    return None


def set_cached_store(slug: str, payload: dict, ttl_seconds: int = 60):
    if len(_store_cache) > 200:
        _store_cache.clear()
    _store_cache[slug] = (time.monotonic() + ttl_seconds, payload)


def invalidate_store_cache(slug: str = None):
    if slug:
        _store_cache.pop(slug, None)
    else:
        _store_cache.clear()


PUBLIC_FIELDS = ["name", "slug", "industry", "description", "welcome_message", "email", "phone", "whatsapp",
                 "website", "address", "maps_url", "hours", "google_review_url", "logo_url", "favicon_url",
                 "cover_url", "gallery", "primary_color", "secondary_color", "default_language", "catalog_label", "currency", "enabled_languages", "show_amperaa_branding"]
EVENT_TYPES = {"page_view", "qr_visit", "rating_select", "regenerate", "google_open", "own_review_open",
               "directions_open", "contact_open", "social_open", "item_view", "catalog_view", "share", "pwa_install", "copy_failed", "topic_select"}


async def live_store(slug: str) -> dict:
    store = await db.stores.find_one({"slug": slug})
    if not store or not store_is_live(store):
        raise HTTPException(404, "This business page is not available")
    return store


def template_scope(store: dict) -> dict:
    return {"$or": [{"store_ids": store["_id"]},
                    {"is_global": True, "industry": {"$in": [None, "", store.get("industry")]}}]}


async def public_payload(store: dict) -> dict:
    f = store.get("features") or {}
    out = {k: store.get(k) for k in PUBLIC_FIELDS}
    out["id"] = str(store["_id"])
    out["features"] = f
    out["social_links"] = store.get("social_links", []) if f.get("social_links") else []
    if not f.get("reviews"):
        out["google_review_url"] = None

    sid = store["_id"]
    coros = {}

    if f.get("menu_catalog"):
        coros["cats"] = db.menu_categories.find({"store_id": sid, "active": True}).sort("sort", 1).to_list(100)
        coros["items"] = db.menu_items.find({"store_id": sid, "active": True}).sort("sort", 1).to_list(500)
    if f.get("stamp_cards"):
        coros["stamp_prog"] = db.stamp_programs.find_one({"store_id": sid})

    from routes_v3_public import v3_gather_coros, v3_apply_payload
    coros.update(v3_gather_coros(store))

    if coros:
        keys = list(coros.keys())
        results = await asyncio.gather(*(coros[k] for k in keys), return_exceptions=True)
        res_dict = dict(zip(keys, results))
    else:
        res_dict = {}

    if f.get("menu_catalog"):
        cats = res_dict.get("cats")
        items = res_dict.get("items")
        out["menu"] = {"categories": ser(cats) if isinstance(cats, list) else [],
                       "items": ser(items) if isinstance(items, list) else []}
    if f.get("stamp_cards"):
        p = res_dict.get("stamp_prog")
        out["stamp_program"] = ser({k: p.get(k) for k in ("target", "reward_description", "conditions", "active",
                                                          "active_from", "active_to")}) if isinstance(p, dict) else None

    v3_apply_payload(store, out, res_dict)
    return out


@router.get("/stores/{slug}")
async def bootstrap(slug: str, request: Request, response: Response):
    response.headers["Cache-Control"] = "public, max-age=60, s-maxage=300, stale-while-revalidate=600"
    cached = get_cached_store(slug)
    if cached is not None:
        return cached

    await rate_limit(f"pub:{client_ip(request)}", 300, 60)
    store = await live_store(slug)
    payload = await public_payload(store)
    set_cached_store(slug, payload, ttl_seconds=60)
    return payload


@router.get("/resolve")
async def resolve(host: str, response: Response):
    response.headers["Cache-Control"] = "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"
    d = await db.store_domains.find_one({"hostname": host.lower().split(":")[0], "status": "active"})
    if not d:
        raise HTTPException(404, "Domain not mapped")
    store = await db.stores.find_one({"_id": d["store_id"]}, {"slug": 1})
    if not store:
        raise HTTPException(404, "Domain not mapped")
    return {"slug": store["slug"]}


class EventIn(BaseModel):
    type: str
    session_id: str = Field(min_length=6, max_length=64)
    rating: Optional[int] = Field(default=None, ge=1, le=5)
    source: Optional[str] = Field(default=None, max_length=20)
    meta: Optional[dict] = None


async def record(store, etype, session_id, rating=None, source=None, meta=None):
    await db.analytics_events.insert_one({"store_id": store["_id"], "type": etype, "session_id": session_id,
                                          "rating": rating, "source": source, "meta": meta or {}, "created_at": now()})


@router.post("/stores/{slug}/events")
async def event(slug: str, body: EventIn, request: Request):
    if body.type not in EVENT_TYPES:
        raise HTTPException(422, "Unknown event")
    await rate_limit(f"ev:{client_ip(request)}", 120, 60)
    store = await live_store(slug)
    await record(store, body.type, body.session_id, body.rating, body.source, {k: str(v)[:80] for k, v in (body.meta or {}).items()})
    return {"ok": True}


@router.get("/go/{slug}")
async def go_google(slug: str):
    store = await live_store(slug)
    if not (store.get("features") or {}).get("reviews") or not store.get("google_review_url"):
        raise HTTPException(404, "Review link not configured")
    await record(store, "google_qr_scan", "qr-direct", source="qr")
    return RedirectResponse(store["google_review_url"], status_code=302)


class SuggestIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    session_id: str = Field(min_length=6, max_length=64)
    exclude_ids: List[str] = Field(default_factory=list, max_length=300)
    language: Optional[str] = Field(default=None, max_length=10)
    regenerate: bool = False
    topics: List[str] = Field(default_factory=list, max_length=8)


async def sample_eligible(store, rating, language, exclude, topics=None):
    match = {"active": True, "rating": rating, "language": language, **template_scope(store)}
    if topics:
        match["tags"] = {"$in": topics}
    if exclude:
        match["_id"] = {"$nin": exclude}
    pipe = [{"$match": match},
            {"$lookup": {"from": "review_usage", "localField": "hash", "foreignField": "_id", "as": "u"}},
            {"$match": {"$or": [{"u": {"$size": 0}}, {"u.0.next_eligible_at": {"$lte": now()}}]}},
            {"$facet": {"total": [{"$count": "n"}], "items": [{"$sample": {"size": 3}}, {"$project": {"text": 1, "rating": 1, "tags": 1}}]}}]
    r = (await db.review_templates.aggregate(pipe).to_list(1))[0]
    return r["items"], (r["total"][0]["n"] if r["total"] else 0)


@router.post("/stores/{slug}/suggestions")
async def suggestions(slug: str, body: SuggestIn, request: Request):
    await rate_limit(f"sg:{client_ip(request)}", 60, 60)
    store = await live_store(slug)
    if not (store.get("features") or {}).get("reviews"):
        raise HTTPException(403, "Reviews are not enabled")
    lang = body.language or store.get("default_language") or "en"
    if lang not in (store.get("enabled_languages") or [store.get("default_language") or "en"]):
        raise HTTPException(422, "This language is not enabled for this store")
    exclude = []
    for i in body.exclude_ids:
        try:
            exclude.append(oid(i))
        except HTTPException:
            pass
    topics = [t[:40] for t in body.topics]
    items, remaining = await sample_eligible(store, body.rating, lang, exclude, topics)
    if topics and not items:
        items, remaining = await sample_eligible(store, body.rating, lang, exclude)
    cycled = False
    if not items and exclude:
        items, remaining = await sample_eligible(store, body.rating, lang, [])
        cycled = True
    await record(store, "regenerate" if body.regenerate else "suggestions_shown", body.session_id, body.rating)
    return {"items": ser(items), "remaining": remaining, "cycled": cycled, "exhausted": not items}


class CopyIn(BaseModel):
    template_id: str
    session_id: str = Field(min_length=6, max_length=64)
    edited: bool = False


@router.post("/stores/{slug}/copy")
async def copy(slug: str, body: CopyIn, request: Request):
    await rate_limit(f"cp:{client_ip(request)}", 20, 60)
    store = await live_store(slug)
    if not (store.get("features") or {}).get("reviews"):
        raise HTTPException(403, "Reviews are not enabled")
    t = await db.review_templates.find_one({"_id": oid(body.template_id), "active": True, **template_scope(store)})
    if not t:
        raise HTTPException(404, "Suggestion is no longer available")
    settings = await get_settings()
    ts = now()
    nxt = add_months(ts, int(settings.get("cooldown_months", 6)))
    try:
        await db.review_usage.find_one_and_update(
            {"_id": t["hash"], "next_eligible_at": {"$lte": ts}},
            {"$set": {"next_eligible_at": nxt, "last_used_at": ts, "last_store_id": store["_id"],
                      "last_template_id": t["_id"]}, "$inc": {"uses": 1}},
            upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        u = await db.review_usage.find_one({"_id": t["hash"]})
        raise HTTPException(409, {"message": "Another customer just used this suggestion. Please pick another one.",
                                  "next_eligible_at": ser(u["next_eligible_at"]) if u else None})
    await db.review_usage_events.insert_one({"template_id": t["_id"], "hash": t["hash"], "store_id": store["_id"],
                                             "rating": t["rating"], "session_id": body.session_id,
                                             "edited": body.edited, "copied_at": ts, "next_eligible_at": nxt})
    await record(store, "suggestion_copy", body.session_id, t["rating"], meta={"template_id": str(t["_id"])})
    return {"ok": True, "text": t["text"], "next_eligible_at": ser(nxt)}


# ---------- customer stamp card ----------

async def stamp_store(slug):
    store = await live_store(slug)
    f = store.get("features") or {}
    if not (f.get("stamp_cards") and f.get("customer_auth")):
        raise HTTPException(403, "Stamp cards are not enabled for this store")
    return store


@router.get("/stores/{slug}/stamps/me")
async def my_stamps(slug: str, user: dict = Depends(current_user)):
    store = await stamp_store(slug)
    req = await db.stamp_requests.find_one({"store_id": store["_id"], "customer_id": user["_id"]})
    card = await db.stamp_cards.find_one({"store_id": store["_id"], "customer_id": user["_id"]})
    txns = []
    if card:
        txns = await db.stamp_transactions.find({"card_id": card["_id"]}).sort("created_at", -1).limit(10).to_list(10)
    return {"user": {"name": user.get("name"), "email": user["email"], "role": user["role"]},
            "request": ser(req), "card": ser(card), "transactions": ser(txns),
            "rewards_enabled": bool((store.get("features") or {}).get("rewards"))}


@router.post("/stores/{slug}/stamps/enroll")
async def enroll(slug: str, request: Request, user: dict = Depends(current_user)):
    await rate_limit(f"enr:{user['_id']}", 10, 3600)
    store = await stamp_store(slug)
    if user["role"] != "customer":
        raise HTTPException(403, "Only customer accounts can join stamp programs")
    p = await db.stamp_programs.find_one({"store_id": store["_id"]})
    t = now()
    if not p or not p.get("active") or (p.get("active_to") and aware(p["active_to"]) < t) or \
            (p.get("active_from") and aware(p["active_from"]) > t):
        raise HTTPException(400, "The stamp program is not currently active")
    existing = await db.stamp_requests.find_one({"store_id": store["_id"], "customer_id": user["_id"]})
    if existing and existing["status"] in ("pending", "approved"):
        return ser(existing)
    doc = await db.stamp_requests.find_one_and_update(
        {"store_id": store["_id"], "customer_id": user["_id"]},
        {"$set": {"status": "pending", "requested_at": t, "customer_email": user["email"],
                  "customer_name": user.get("name")}},
        upsert=True, return_document=ReturnDocument.AFTER)
    return ser(doc)


@router.post("/stores/{slug}/stamps/claim")
async def claim(slug: str, user: dict = Depends(current_user)):
    store = await stamp_store(slug)
    if not (store.get("features") or {}).get("rewards"):
        raise HTTPException(403, "Rewards are not enabled for this store")
    card = await db.stamp_cards.find_one_and_update(
        {"store_id": store["_id"], "customer_id": user["_id"], "status": "reward_ready"},
        {"$set": {"claim_requested_at": now()}}, return_document=ReturnDocument.AFTER)
    if not card:
        raise HTTPException(400, "No reward is ready to claim")
    return ser(card)
