from mongo_driver import aggregate_cursor
from ordering_policy import service_flags
from item_services import item_service_kind
from typing import Optional, List
from fastapi import APIRouter, Request, Response, HTTPException, Depends
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from core import (db, now, ser, oid, store_is_live, rate_limit, client_ip, get_settings, add_months,
                  current_user, aware, store_access, require_roles)
from review_cooldowns import cooldown_lookup, claim_cooldown
from review_template_scope import template_scope
from review_topic_normalization import normalize_topic, normalized_topic_expression
from review_topics import matching_topic_keys

router = APIRouter(prefix="/api/public")
NO_REVIEWS_MESSAGE = "No reviews available in this language for your selected topics. Try selecting different topics or another language."

PUBLIC_FIELDS = ["primary_action", "primary_action_label", "primary_action_message", "booking_whatsapp_enabled", "booking_whatsapp_message", "name", "slug", "industry", "description", "welcome_message", "email", "phone", "whatsapp",
                 "website", "address", "maps_url", "map_embed_url", "information_home", "information_poster_url", "hours", "google_review_url", "logo_url", "favicon_url",
                 "cover_url", "gallery", "primary_color", "secondary_color", "default_language", "catalog_label", "currency", "enabled_languages", "show_amperaa_branding"]
EVENT_TYPES = {"page_view", "qr_visit", "rating_select", "regenerate", "google_open", "own_review_open",
               "directions_open", "contact_open", "social_open", "item_view", "catalog_view", "share", "pwa_install", "copy_failed", "topic_select"}


async def live_store(slug: str) -> dict:
    store = await db.stores.find_one({"slug": slug})
    if not store or not store_is_live(store):
        raise HTTPException(404, "This business page is not available")
    return store


def public_payment_details(store: dict) -> dict:
    enabled = (store.get("features") or {}).get("payment_qr") is True
    return {field: (store.get(field) or None) if enabled else None
            for field in ("payment_qr_url", "payment_upi_id")}


async def public_payload(store: dict) -> dict:
    f = store.get("features") or {}
    out = {k: store.get(k) for k in PUBLIC_FIELDS}
    out["id"] = str(store["_id"])
    out["features"] = f
    out.update(public_payment_details(store))
    out["service_availability"] = service_flags(store)
    out["social_links"] = store.get("social_links", []) if f.get("social_links") else []
    if not f.get("reviews"):
        out["google_review_url"] = None
    if f.get("menu_catalog"):
        cats = await db.menu_categories.find({"store_id": store["_id"], "active": True}).sort("sort", 1).to_list(100)
        items = await db.menu_items.find({"store_id": store["_id"], "active": True}).sort("sort", 1).to_list(500)
        for item in items:
            item["service_kind"] = item_service_kind(item)
        out["menu"] = {"categories": ser(cats), "items": ser(items)}
    if f.get("stamp_cards"):
        p = await db.stamp_programs.find_one({"store_id": store["_id"]})
        out["stamp_program"] = ser({k: p.get(k) for k in ("target", "reward_description", "conditions", "active",
                                                          "active_from", "active_to")}) if p else None
    from routes_v3_public import v3_payload
    await v3_payload(store, out)
    return out


@router.get("/stores/{slug}")
async def bootstrap(slug: str, request: Request, response: Response):
    await rate_limit(f"pub:{client_ip(request)}", 300, 60)
    store = await live_store(slug)
    response.headers["Cache-Control"] = ("no-store" if (store.get("features") or {}).get("payment_qr")
                                         else "public, max-age=15, stale-while-revalidate=60")
    return await public_payload(store)


@router.get("/stores/{slug}/payment-qr")
async def payment_qr(slug: str, request: Request, response: Response):
    await rate_limit(f"pub:{client_ip(request)}", 300, 60)
    response.headers["Cache-Control"] = "no-store"
    store = await live_store(slug)
    details = public_payment_details(store)
    upi_id = details["payment_upi_id"]
    return {"url": details["payment_qr_url"], "upi_id": upi_id,
            "payee_name": store["name"] if upi_id else None}


@router.get("/resolve")
async def resolve(host: str):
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
    return RedirectResponse(store["google_review_url"], status_code=302, headers={"Cache-Control": "no-store"})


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
        topics = await matching_topic_keys(db, store, topics)
        normalized_match = {"$let": {"vars": {"tags": {"$map": {
            "input": {"$cond": [{"$isArray": "$tags"}, "$tags", []]}, "as": "tag",
            "in": normalized_topic_expression("$$tag")}}}, "in":
                {"$gt": [{"$size": {"$setIntersection": ["$$tags", topics]}}, 0]}}}
        # Fast path for maintained tags, exact legacy fallback for untouched or
        # externally edited documents. Original display tags are never changed.
        source_matches = {"$eq": [{"$ifNull": ["$tags_source", None]}, "$tags"]}
        match["$and"] = [{"$or": [
            {"tags_normalized": {"$in": topics}, "$expr": source_matches},
            {"$expr": {"$and": [{"$not": [source_matches]}, normalized_match]}}]}]
    if exclude:
        match["_id"] = {"$nin": exclude}
    pipe = [{"$match": match}, {"$project": {"text": 1, "rating": 1, "tags": 1}},
            cooldown_lookup(store["_id"]),
            {"$match": {"$or": [{"u": {"$size": 0}}, {"u.0.cooldown_expires_at": {"$lte": now()}}]}},
            {"$facet": {"total": [{"$count": "n"}], "items": [{"$sample": {"size": 3}}, {"$project": {"text": 1, "rating": 1, "tags": 1}}]}}]
    r = (await (await aggregate_cursor(db.review_templates, pipe)).to_list(1))[0]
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
    topics = list({key for t in body.topics if (key := normalize_topic(t))})
    items, remaining = await sample_eligible(store, body.rating, lang, exclude, topics)
    cycled = False
    if not items and exclude:
        items, remaining = await sample_eligible(store, body.rating, lang, [], topics)
        cycled = True
    await record(store, "regenerate" if body.regenerate else "suggestions_shown", body.session_id, body.rating)
    return {"items": ser(items), "remaining": remaining, "cycled": cycled, "exhausted": not items,
            "message": NO_REVIEWS_MESSAGE if not items else None}


class PreviewIn(SuggestIn):
    store_id: Optional[str] = None
    industry: str = Field(default="", max_length=60)


@router.post("/review-preview")
async def review_preview(body: PreviewIn, user: dict = Depends(require_roles("super_admin", "store_admin"))):
    if body.store_id:
        store = await store_access(body.store_id, user)
    elif user["role"] == "super_admin":
        store = {"_id": None}
    else:
        raise HTTPException(422, "Select an existing store to preview")
    if user["role"] != "super_admin" and (body.language or "en") not in (store.get("enabled_languages") or [store.get("default_language") or "en"]):
        raise HTTPException(422, "This language is not enabled for this store")
    store = {**store, "industry": body.industry if user["role"] == "super_admin" else store.get("industry")}
    exclude = [oid(i) for i in body.exclude_ids]
    topics = list({key for t in body.topics if (key := normalize_topic(t))})
    items, remaining = await sample_eligible(store, body.rating, body.language or "en", exclude, topics)
    cycled = False
    if not items and exclude:
        items, remaining = await sample_eligible(store, body.rating, body.language or "en", [], topics)
        cycled = True
    return {"items": ser(items), "remaining": remaining, "cycled": cycled, "exhausted": not items,
            "message": NO_REVIEWS_MESSAGE if not items else None}


@router.get("/review-preview/topics")
async def preview_topics(industry: str = "", store_id: Optional[str] = None,
                         user: dict = Depends(require_roles("super_admin", "store_admin"))):
    if store_id:
        store = await store_access(store_id, user)
    elif user["role"] == "super_admin":
        store = {"_id": None}
    else:
        raise HTTPException(422, "Select an existing store to preview")
    if user["role"] != "super_admin":
        industry = store.get("industry") or ""
    scope = [{"store_ids": {"$size": 0}, "industry": {"$in": [None, "", industry]}}]
    if store["_id"] is not None:
        scope.append({"store_ids": store["_id"]})
    configured = await db.review_topics.find({"active": True, "$or": scope}, {"ai_context": 0, "store_ids": 0}).to_list(100)
    return ser(configured)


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
    await claim_cooldown(store["_id"], t["_id"], ts, nxt)
    await db.review_usage_events.insert_one({"template_id": t["_id"], "hash": t["hash"], "store_id": store["_id"],
                                             "rating": t["rating"], "language": t["language"], "text": t["text"],
                                             "tags": t.get("tags", []), "snapshot_version": 1, "session_id": body.session_id,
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
