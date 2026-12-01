from qr_routing import effective_qr_kind, qr_path, legacy_frontend_origin
from review_library_topics import library_topics
from offer_points import credit_claim
import logging
import asyncio
import os
import secrets
import uuid
from datetime import datetime, timedelta, date, time, timezone
from zoneinfo import ZoneInfo
from typing import Optional, List
from fastapi import APIRouter, Request, Depends, HTTPException, UploadFile, File
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from core import db, now, ser, oid, rate_limit, client_ip, current_user, optional_user, aware, rand_code
from routes_public import live_store, record

router = APIRouter(prefix="/api/public")
LANG_NAMES = {"en": "English", "hi": "Hindi (Devanagari script)", "gu": "Gujarati (Gujarati script)"}
DEFAULT_SECTIONS = [{"key": k, "visible": True} for k in ("offers", "featured", "catalogs", "review_cta", "loyalty", "booking", "info")]


def feat(store, k):
    return bool((store.get("features") or {}).get(k))


def customer(user):
    if user["role"] != "customer":
        raise HTTPException(403, "Please use a customer account")
    return user


def topic_scope(store):
    return {"active": True, "$or": [{"store_ids": store["_id"]},
                                    {"store_ids": {"$size": 0}, "industry": {"$in": [None, "", store.get("industry")]}}]}


async def v3_payload(store: dict, out: dict):
    out["home_sections"] = store.get("home_sections") or DEFAULT_SECTIONS
    out["ai_mode"] = (store.get("ai") or {}).get("mode", "manual") if feat(store, "ai_assist") else "manual"
    if feat(store, "menu_catalog"):
        out["catalogs"] = ser(await db.catalogs.find({"store_id": store["_id"], "active": True}).sort("sort", 1).to_list(50))
    if feat(store, "reviews"):
        configured = await db.review_topics.find(topic_scope(store), {"ai_context": 0, "store_ids": 0}).to_list(100)
        out["topics"] = ser(await library_topics(db, store, configured))
    if feat(store, "offers"):
        t = now()
        offers = await db.offers.find({"store_id": store["_id"], "active": True, "$and": [
            {"$or": [{"starts_at": None}, {"starts_at": {"$lte": t}}]}, {"$or": [{"ends_at": None}, {"ends_at": {"$gte": t}}]}]},
            {"customer_emails": 0, "claim_revision": 0}).to_list(50)
        out["offers"] = ser(offers)
    lc = store.get("loyalty_config") or {}
    if feat(store, "points"):
        out["loyalty_config"] = {k: lc.get(k) for k in ("points_per_visit", "points_per_100", "birthday_points", "tiers", "milestones")}


# ---------- AI review drafting ----------

class DraftIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    language: str = Field(pattern="^(en|hi|gu)$")
    topic_ids: List[str] = Field(default_factory=list, max_length=8)
    experience: str = Field(min_length=10, max_length=600)
    length: str = Field(default="medium", pattern="^(short|medium|detailed)$")
    session_id: str = Field(min_length=6, max_length=64)


async def ai_guard(store, session_id):
    cfg = store.get("ai") or {}
    if not feat(store, "ai_assist") or cfg.get("mode") not in ("ai", "hybrid"):
        raise HTTPException(403, "AI writing help is not enabled for this store")
    if not os.environ.get("EMERGENT_LLM_KEY") or not os.environ.get("AI_MODEL"):
        raise HTTPException(503, "AI writing help is not configured yet")
    gs = await db.settings.find_one({"_id": "global"}) or {}
    if gs.get("ai_enabled") is False:
        raise HTTPException(503, "AI writing help is paused by the platform")
    t0 = now().replace(hour=0, minute=0, second=0, microsecond=0)
    m0 = t0.replace(day=1)
    sid = store["_id"]
    if await db.ai_usage_events.count_documents({"store_id": sid, "created_at": {"$gte": t0}}) >= cfg.get("daily_limit", 100):
        raise HTTPException(429, "Today's AI limit for this store is reached. Please use the manual suggestions.")
    month = await db.ai_usage_events.aggregate([{"$match": {"store_id": sid, "created_at": {"$gte": m0}}},
                                                {"$group": {"_id": None, "n": {"$sum": 1}, "cost": {"$sum": "$cost_usd"}}}]).to_list(1)
    month = month[0] if month else {"n": 0, "cost": 0}
    if month["n"] >= cfg.get("monthly_limit", 1500) or month["cost"] >= cfg.get("monthly_budget_usd", 5):
        raise HTTPException(429, "This month's AI budget for this store is used up. Please use the manual suggestions.")
    sub_ai = ((store.get("subscription") or {}).get("limits") or {}).get("ai_monthly")
    if sub_ai is not None and month["n"] >= sub_ai:
        raise HTTPException(429, "The plan's AI credits are used up for this month.")
    if await db.ai_usage_events.count_documents({"store_id": sid, "session_id": session_id, "created_at": {"$gte": t0}}) > cfg.get("max_regenerations", 3):
        raise HTTPException(429, "You've reached the number of AI drafts for this visit. You can edit the last draft or write your own.")
    return cfg


@router.post("/stores/{slug}/ai/draft")
async def ai_draft(slug: str, body: DraftIn, request: Request):
    await rate_limit(f"ai:{client_ip(request)}", 8, 60)
    store = await live_store(slug)
    if body.language not in (store.get("enabled_languages") or ["en"]):
        raise HTTPException(422, "This language is not enabled for this store")
    cfg = await ai_guard(store, body.session_id)
    ids = []
    for i in body.topic_ids:
        try:
            ids.append(oid(i))
        except HTTPException:
            pass
    topics = await db.review_topics.find({"_id": {"$in": ids}, **topic_scope(store)}).to_list(8)
    words = {"short": "1-2 sentences", "medium": "3-4 sentences", "detailed": "5-7 sentences"}[body.length]
    system = ("You help a real customer turn their own notes into a draft Google review. Use ONLY facts the customer wrote. "
              "Never invent dishes, staff names, prices, visits or claims. Match the star rating's tone honestly, including criticism. "
              "No hashtags, no emojis, no mention of AI, rewards or the business asking for a review. Output only the review text.")
    prompt = (f"Business: {store.get('name')} ({store.get('industry') or 'local business'}).\nStar rating: {body.rating}/5.\n"
              f"Topics the customer chose: {', '.join((t.get('labels') or {}).get('en', t.get('key', '')) + (' - ' + t['ai_context'] if t.get('ai_context') else '') for t in topics) or 'none'}.\n"
              f"Customer's own words: \"{body.experience.strip()}\"\n"
              f"Write the draft in {LANG_NAMES[body.language]}, {words}, first person.")
    from emergentintegrations.llm.chat import LlmChat, UserMessage
    chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=f"draft-{uuid.uuid4().hex}", system_message=system) \
        .with_model("openai", os.environ["AI_MODEL"])
    ok, text, err = True, "", None
    try:
        text = (await asyncio.wait_for(chat.send_message(UserMessage(text=prompt)), timeout=30) or "").strip()
        if not text:
            raise ValueError("empty response")
    except Exception as e:
        ok, err = False, str(e)[:200]
    tokens = (len(system) + len(prompt) + len(text)) // 4
    cost = round(tokens / 1000 * float(os.environ.get("AI_COST_PER_1K_TOKENS") or 0), 6)
    ev = await db.ai_usage_events.insert_one({"store_id": store["_id"], "session_id": body.session_id, "rating": body.rating,
                                              "language": body.language, "length": body.length, "tokens": tokens, "cost_usd": cost,
                                              "model": os.environ["AI_MODEL"], "ok": ok, "error": err, "copied": False, "created_at": now()})
    await record(store, "ai_draft", body.session_id, body.rating, meta={"ok": ok})
    if not ok:
        raise HTTPException(502, "AI writing help is unavailable right now. Please use the manual suggestions or write your own.")
    return {"draft_id": str(ev.inserted_id), "text": text[:int(cfg.get("max_tokens", 350)) * 4],
            "notice": "AI draft based only on what you wrote — check and edit it before posting."}


class CopiedIn(BaseModel):
    draft_id: str
    session_id: str = Field(min_length=6, max_length=64)


@router.post("/stores/{slug}/ai/copied")
async def ai_copied(slug: str, body: CopiedIn):
    store = await live_store(slug)
    r = await db.ai_usage_events.update_one({"_id": oid(body.draft_id), "store_id": store["_id"], "session_id": body.session_id},
                                            {"$set": {"copied": True, "copied_at": now()}})
    if r.modified_count:
        await record(store, "ai_copy", body.session_id)
    return {"ok": True}


# ---------- feedback ----------

class FeedbackIn(BaseModel):
    category: str = Field(pattern="^(service|quality|cleanliness|staff|pricing|waiting|billing|other)$")
    message: str = Field(min_length=5, max_length=2000)
    name: Optional[str] = Field(default="", max_length=80)
    contact: Optional[str] = Field(default="", max_length=120)
    images: List[str] = Field(default_factory=list, max_length=4)
    rating: Optional[int] = Field(default=None, ge=1, le=5)


def ticket_out(t):
    t = dict(t)
    t.pop("access_key", None)
    t["messages"] = [m for m in t.get("messages", []) if not m.get("internal")]
    t.pop("internal_notes", None)
    t.pop("assigned_to", None)
    return ser(t)


@router.post("/stores/{slug}/feedback")
async def submit_feedback(slug: str, body: FeedbackIn, request: Request):
    await rate_limit(f"fb:{client_ip(request)}", 5, 600)
    store = await live_store(slug)
    if not feat(store, "feedback"):
        raise HTTPException(403, "Feedback is not enabled for this store")
    user = await optional_user(request)
    imgs = [u for u in body.images if u.startswith("/api/media/file/") or u.startswith("https://")]
    key = secrets.token_urlsafe(16)
    doc = {"store_id": store["_id"], "customer_id": user["_id"] if user and user["role"] == "customer" else None,
           "number": rand_code(6), "category": body.category, "rating": body.rating, "name": body.name or (user or {}).get("name"),
           "contact": body.contact or (user or {}).get("email"), "images": imgs, "status": "new", "access_key": key,
           "messages": [{"by": "customer", "text": body.message, "internal": False, "at": now()}], "created_at": now(), "updated_at": now()}
    doc["_id"] = (await db.feedback_tickets.insert_one(doc)).inserted_id
    await record(store, "feedback_submit", "fb", meta={"category": body.category})
    return {**ticket_out(doc), "access_key": key}


async def ticket_for(tid, key, request):
    t = await db.feedback_tickets.find_one({"_id": oid(tid)})
    user = await optional_user(request)
    if not t or not ((key and secrets.compare_digest(key, t.get("access_key", ""))) or (user and t.get("customer_id") == user["_id"])):
        raise HTTPException(404, "Ticket not found")
    return t


@router.get("/feedback/{tid}")
async def get_ticket(tid: str, request: Request, key: str = ""):
    return ticket_out(await ticket_for(tid, key, request))


class FbReply(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    key: Optional[str] = ""


@router.post("/feedback/{tid}/reply")
async def reply_ticket(tid: str, body: FbReply, request: Request):
    await rate_limit(f"fbr:{client_ip(request)}", 20, 600)
    t = await ticket_for(tid, body.key, request)
    if t["status"] == "closed":
        raise HTTPException(400, "This ticket is closed")
    r = await db.feedback_tickets.find_one_and_update({"_id": t["_id"]}, {"$push": {"messages": {"by": "customer", "text": body.text, "internal": False, "at": now()}},
                                                                         "$set": {"status": "open", "updated_at": now()}}, return_document=ReturnDocument.AFTER)
    return ticket_out(r)


@router.post("/feedback/{tid}/reopen")
async def reopen_ticket(tid: str, body: FbReply, request: Request):
    t = await ticket_for(tid, body.key, request)
    if t["status"] != "resolved" or aware(t["updated_at"]) < now() - timedelta(days=14):
        raise HTTPException(400, "Only tickets resolved in the last 14 days can be reopened")
    r = await db.feedback_tickets.find_one_and_update({"_id": t["_id"]}, {"$push": {"messages": {"by": "customer", "text": body.text, "internal": False, "at": now()}},
                                                                         "$set": {"status": "open", "updated_at": now()}}, return_document=ReturnDocument.AFTER)
    return ticket_out(r)


@router.get("/stores/{slug}/feedback/mine")
async def my_tickets(slug: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    return [ticket_out(t) for t in await db.feedback_tickets.find({"store_id": store["_id"], "customer_id": user["_id"]}).sort("updated_at", -1).to_list(50)]


@router.post("/stores/{slug}/upload")
async def customer_upload(slug: str, request: Request, file: UploadFile = File(...), user: dict = Depends(current_user)):
    from routes_media import _process, _storage, MAX_BYTES, APP_PREFIX
    await rate_limit(f"cupl:{user['_id']}", 10, 3600)
    store = await live_store(slug)
    if not feat(store, "feedback"):
        raise HTTPException(403, "Feedback is not enabled for this store")
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "Image must be 5 MB or smaller")
    (full, w, h), _ = await run_in_threadpool(_process, raw, "menu")
    r = await _storage("PUT", f"{APP_PREFIX}/stores/{store['_id']}/feedback/{uuid.uuid4().hex}.webp", content=full, headers={"Content-Type": "image/webp"})
    if r.status_code != 200:
        raise HTTPException(503, "Upload failed. Please try again.")
    path = r.json()["path"]
    await db.media.insert_one({"store_id": store["_id"], "provider": "emergent", "key": path, "url": f"/api/media/file/{path}", "kind": "feedback",
                               "size": len(full), "width": w, "height": h, "is_deleted": False, "uploaded_by": user["_id"], "created_at": now()})
    return {"url": f"/api/media/file/{path}"}


# ---------- offers ----------

async def verified_visits(store_id, cid):
    a = await db.loyalty_accounts.find_one({"store_id": store_id, "customer_id": cid})
    stamps = await db.stamp_transactions.count_documents({"store_id": store_id, "customer_id": cid, "type": "stamp"})
    return (a or {}).get("visits", 0) + stamps


@router.post("/stores/{slug}/offers/{offer_id}/claim")
async def claim_offer(slug: str, offer_id: str, request: Request, user: dict = Depends(current_user)):
    customer(user)
    await rate_limit(f"offer:{user['_id']}", 20, 600)
    store = await live_store(slug)
    if not feat(store, "offers"):
        raise HTTPException(403, "Offers are not enabled")
    o = await db.offers.find_one({"_id": oid(offer_id), "store_id": store["_id"], "active": True})
    t = now()
    if not o or (o.get("starts_at") and aware(o["starts_at"]) > t) or (o.get("ends_at") and aware(o["ends_at"]) < t):
        raise HTTPException(404, "This offer is not available")
    el = o.get("eligibility", "all")
    if el == "loyalty" and not (await db.stamp_cards.find_one({"store_id": store["_id"], "customer_id": user["_id"]}) or
                                await db.loyalty_accounts.find_one({"store_id": store["_id"], "customer_id": user["_id"]})):
        raise HTTPException(403, "This offer is for loyalty members")
    if el == "returning" and await verified_visits(store["_id"], user["_id"]) < 1:
        raise HTTPException(403, "This offer is for returning customers with a verified visit")
    if el == "birthday":
        p = await db.customer_prefs.find_one({"store_id": store["_id"], "customer_id": user["_id"]}) or {}
        if (p.get("birthday") or "")[5:7] != f"{t.month:02d}":
            raise HTTPException(403, "This offer is available in your birthday month (add your birthday in your account)")
    if el == "specific" and user["email"] not in (o.get("customer_emails") or []):
        raise HTTPException(403, "This offer is not available for your account")
    async def issue(session):
        locked = await db.offers.find_one_and_update(
            {"_id": o["_id"], "store_id": store["_id"], "active": True},
            {"$inc": {"claim_revision": 1}}, return_document=ReturnDocument.AFTER, session=session)
        if not locked:
            raise HTTPException(404, "This offer is not available")
        await db.store_customers.update_one(
            {"store_id": store["_id"], "customer_id": user["_id"]},
            {"$set": {"updated_at": t, "last_activity_at": t}, "$setOnInsert": {
                "identity_key": f"account:{user['_id']}", "name": user.get("name") or user["email"],
                "email": user["email"], "normalized_email": user["email"].lower(),
                "phone": user.get("phone") or "", "normalized_phone": "".join(c for c in (user.get("phone") or "") if c.isdigit()),
                "source": "offer_claim", "active": True, "version": 1, "created_at": t}}, upsert=True, session=session)
        mine = await db.offer_redemptions.count_documents({"offer_id": locked["_id"], "customer_id": user["_id"]}, session=session)
        open_ = await db.offer_redemptions.find_one({"offer_id": locked["_id"], "customer_id": user["_id"], "status": "issued", "expires_at": {"$gt": t}}, session=session)
        if open_:
            await credit_claim(db, store, open_, session)
            return open_
        if mine >= locked.get("per_customer_limit", 1):
            raise HTTPException(409, "You've already used this offer")
        if locked.get("max_redemptions") and await db.offer_redemptions.count_documents({"offer_id": locked["_id"]}, session=session) >= locked["max_redemptions"]:
            raise HTTPException(409, "This offer has been fully claimed")
        exp = min(aware(locked["ends_at"]), t + timedelta(days=7)) if locked.get("ends_at") else t + timedelta(days=7)
        doc = {"offer_id": locked["_id"], "store_id": store["_id"], "customer_id": user["_id"], "code": rand_code(6), "status": "issued",
               "title": locked["title"], "points_awarded": locked.get("points_on_claim", 0), "expires_at": exp, "created_at": t}
        doc["_id"] = (await db.offer_redemptions.insert_one(doc, session=session)).inserted_id
        await credit_claim(db, store, doc, session)
        return doc

    async with await db.client.start_session() as session:
        doc = await session.with_transaction(issue)
    await record(store, "offer_claim", "offer", meta={"offer_id": offer_id})
    return ser(doc)


# ---------- loyalty / passport ----------

@router.get("/stores/{slug}/loyalty/me")
async def loyalty_me(slug: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    acc = await db.loyalty_accounts.find_one({"store_id": store["_id"], "customer_id": user["_id"]})
    txns = await db.loyalty_transactions.find({"store_id": store["_id"], "customer_id": user["_id"]}).sort("created_at", -1).limit(20).to_list(20)
    codes = await db.offer_redemptions.find({"store_id": store["_id"], "customer_id": user["_id"]}).sort("created_at", -1).limit(20).to_list(20)
    return {"account": ser(acc), "transactions": ser(txns), "offer_codes": ser(codes)}


@router.post("/stores/{slug}/loyalty/birthday")
async def birthday_bonus(slug: str, user: dict = Depends(current_user)):
    customer(user)
    store = await live_store(slug)
    if not feat(store, "points"):
        raise HTTPException(403, "Points are not enabled")
    p = await db.customer_prefs.find_one({"store_id": store["_id"], "customer_id": user["_id"]}) or {}
    if (p.get("birthday") or "")[5:7] != f"{now().month:02d}":
        raise HTTPException(400, "Birthday rewards can be claimed during your birthday month")
    from routes_v3_store import post_points
    pts = int((store.get("loyalty_config") or {}).get("birthday_points", 50))
    acc = await post_points(store, user["_id"], "birthday", pts, f"bday:{store['_id']}:{user['_id']}:{now().year}", "Birthday reward")
    if acc is None:
        raise HTTPException(409, "Birthday reward already claimed this year")
    return {"ok": True, "points_added": pts}


@router.get("/passport")
async def passport(user: dict = Depends(current_user)):
    cid = user["_id"]
    sids = set()
    for coll in ("stamp_cards", "loyalty_accounts", "stamp_requests", "favorites", "customer_prefs"):
        sids |= set(await db[coll].distinct("store_id", {"customer_id": cid}))
    stores = await db.stores.find({"_id": {"$in": list(sids)}, "status": "active"}, {"name": 1, "slug": 1, "logo_url": 1, "primary_color": 1}).to_list(100)
    out = []
    for s in stores:
        card = await db.stamp_cards.find_one({"store_id": s["_id"], "customer_id": cid}, {"stamps": 1, "target": 1, "status": 1, "expires_at": 1, "reward_description": 1})
        acc = await db.loyalty_accounts.find_one({"store_id": s["_id"], "customer_id": cid}, {"points": 1, "visits": 1, "tier": 1, "last_visit_at": 1})
        codes = await db.offer_redemptions.find({"store_id": s["_id"], "customer_id": cid, "status": "issued", "expires_at": {"$gt": now()}},
                                                {"code": 1, "title": 1, "expires_at": 1}).to_list(20)
        favs = await db.favorites.count_documents({"store_id": s["_id"], "customer_id": cid})
        out.append({"store": ser(s), "card": ser(card), "account": ser(acc), "active_codes": ser(codes), "favorites": favs})
    return out


# ---------- favorites, collections, preferences ----------

class FavIn(BaseModel):
    kind: str = Field(pattern="^(item|catalog|offer)$")
    ref_id: str = Field(max_length=40)
    label: Optional[str] = Field(default="", max_length=120)


@router.get("/stores/{slug}/favorites")
async def favorites(slug: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    favs = await db.favorites.find({"store_id": store["_id"], "customer_id": user["_id"]}).sort("created_at", -1).to_list(300)
    cols = await db.customer_collections.find({"store_id": store["_id"], "customer_id": user["_id"]}).to_list(50)
    return {"favorites": ser(favs), "collections": ser(cols)}


@router.post("/stores/{slug}/favorites")
async def toggle_fav(slug: str, body: FavIn, user: dict = Depends(current_user)):
    store = await live_store(slug)
    if not feat(store, "favorites"):
        raise HTTPException(403, "Favorites are not enabled for this store")
    q = {"store_id": store["_id"], "customer_id": user["_id"], "kind": body.kind, "ref_id": body.ref_id}
    if (await db.favorites.delete_one(q)).deleted_count:
        return {"saved": False}
    try:
        await db.favorites.insert_one({**q, "label": body.label, "created_at": now()})
    except DuplicateKeyError:
        pass
    return {"saved": True}


class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    item_ids: List[str] = Field(default_factory=list, max_length=100)
    public: bool = False


@router.post("/stores/{slug}/collections")
async def add_collection(slug: str, body: CollectionIn, user: dict = Depends(current_user)):
    store = await live_store(slug)
    if not feat(store, "favorites"):
        raise HTTPException(403, "Favorites are not enabled for this store")
    if await db.customer_collections.count_documents({"store_id": store["_id"], "customer_id": user["_id"]}) >= 20:
        raise HTTPException(400, "You can create up to 20 collections")
    doc = {**body.model_dump(), "store_id": store["_id"], "customer_id": user["_id"], "share_id": secrets.token_urlsafe(8), "created_at": now()}
    doc["_id"] = (await db.customer_collections.insert_one(doc)).inserted_id
    return ser(doc)


@router.delete("/stores/{slug}/collections/{cid}")
async def del_collection(slug: str, cid: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    await db.customer_collections.delete_one({"_id": oid(cid), "store_id": store["_id"], "customer_id": user["_id"]})
    return {"ok": True}


@router.get("/collections/{share_id}")
async def shared_collection(share_id: str):
    c = await db.customer_collections.find_one({"share_id": share_id, "public": True})
    if not c:
        raise HTTPException(404, "Collection not found")
    items = await db.menu_items.find({"_id": {"$in": [oid(i) for i in c["item_ids"]]}, "store_id": c["store_id"], "active": True},
                                     {"name": 1, "price": 1, "image_url": 1, "images": 1}).to_list(100)
    s = await db.stores.find_one({"_id": c["store_id"]}, {"slug": 1, "name": 1})
    return {"name": c["name"], "store": ser(s), "items": ser(items)}


class PrefsIn(BaseModel):
    consent: bool
    birthday: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    preferred_language: Optional[str] = Field(default=None, pattern="^(en|hi|gu)$")
    favorite_note: Optional[str] = Field(default="", max_length=300)
    marketing: dict = Field(default_factory=dict)


@router.get("/stores/{slug}/prefs")
async def get_prefs(slug: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    return ser(await db.customer_prefs.find_one({"store_id": store["_id"], "customer_id": user["_id"]}, {"_id": 0}))


@router.put("/stores/{slug}/prefs")
async def put_prefs(slug: str, body: PrefsIn, user: dict = Depends(current_user)):
    customer(user)
    store = await live_store(slug)
    data = body.model_dump()
    data["marketing"] = {k: bool(data["marketing"].get(k)) for k in ("in_app", "email", "whatsapp", "sms")} if body.consent else {}
    if not body.consent:
        data.update(favorite_note="", birthday=None)
    await db.customer_prefs.update_one({"store_id": store["_id"], "customer_id": user["_id"]},
                                       {"$set": {**data, "updated_at": now()}, "$setOnInsert": {"created_at": now()}}, upsert=True)
    return {"ok": True}


@router.get("/notifications")
async def notifications(user: dict = Depends(current_user)):
    items = await db.notifications.find({"customer_id": user["_id"]}).sort("created_at", -1).limit(50).to_list(50)
    return ser(items)


@router.post("/notifications/read")
async def notif_read(user: dict = Depends(current_user)):
    await db.notifications.update_many({"customer_id": user["_id"], "read": False}, {"$set": {"read": True}})
    return {"ok": True}


# ---------- bookings ----------

class BookingIn(BaseModel):
    service: str = Field(min_length=2, max_length=120)
    preferred_at: date | datetime
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=30)
    notes: Optional[str] = Field(default="", max_length=500)


@router.post("/stores/{slug}/bookings")
async def book(slug: str, body: BookingIn, request: Request):
    await rate_limit(f"book:{client_ip(request)}", 5, 3600)
    store = await live_store(slug)
    if not feat(store, "bookings"):
        raise HTTPException(403, "Bookings are not enabled")
    if isinstance(body.preferred_at, datetime):
        if aware(body.preferred_at) < now():
            raise HTTPException(422, "Choose a future date")
    else:
        if body.preferred_at < now().astimezone(ZoneInfo(store.get("timezone") or "Asia/Kolkata")).date():
            raise HTTPException(422, "Choose today or a future date")
    user = await optional_user(request)
    doc = {**body.model_dump(), "store_id": store["_id"], "customer_id": user["_id"] if user else None, "status": "requested", "created_at": now()}
    if not isinstance(body.preferred_at, datetime):
        doc["preferred_at"] = datetime.combine(body.preferred_at, time.min, tzinfo=timezone.utc)
    doc["_id"] = (await db.bookings.insert_one(doc)).inserted_id
    return ser(doc)


@router.get("/stores/{slug}/bookings/mine")
async def my_bookings(slug: str, user: dict = Depends(current_user)):
    store = await live_store(slug)
    return ser(await db.bookings.find({"store_id": store["_id"], "customer_id": user["_id"]}).sort("preferred_at", -1).to_list(50))


# ---------- dynamic QR + PWA ----------

async def resolve_qr(code: str, request: Request):
    q = await db.qr_links.find_one({"code": code.upper(), "active": True})
    if not q:
        raise HTTPException(404, "QR code is not active")
    s = await db.stores.find_one({"_id": q["store_id"]})
    from core import store_is_live
    if not s or not store_is_live(s):
        raise HTTPException(404, "This business page is not available")
    try:
        await db.analytics_events.insert_one({"store_id": q["store_id"], "type": "qr_scan", "session_id": f"qr-{client_ip(request)}", "source": q.get("source") or "qr",
            "meta": {"code": q["code"], "kind": effective_qr_kind(q), "campaign": q.get("campaign")}, "created_at": now()})
    except PyMongoError:
        logging.getLogger(__name__).warning("QR scan analytics unavailable; continuing to destination")
    return qr_path(q, s["slug"])


@router.get("/qr-resolve/{code}")
async def qr_resolve(code: str, request: Request):
    from fastapi.responses import JSONResponse
    return JSONResponse({"path": await resolve_qr(code, request)}, headers={"Cache-Control": "no-store"})


@router.get("/q/{code}")
async def qr_redirect(code: str, request: Request):
    path = await resolve_qr(code, request)
    return RedirectResponse(legacy_frontend_origin(request) + path, status_code=302, headers={"Cache-Control": "no-store"})


@router.get("/stores/{slug}/manifest.json")
async def manifest(slug: str):
    store = await live_store(slug)
    icon = store.get("logo_url") or store.get("favicon_url")
    return {"name": store["name"], "short_name": store["name"][:12], "start_url": f"/s/{slug}", "scope": f"/s/{slug}",
            "display": "standalone", "background_color": "#F6F9FE", "theme_color": store.get("primary_color") or "#2563EB",
            "icons": [{"src": icon, "sizes": "512x512", "type": "image/png", "purpose": "any"}] if icon else []}
