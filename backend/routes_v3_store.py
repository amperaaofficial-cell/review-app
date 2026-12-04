from mongo_driver import aggregate_cursor
from ai_provider import ai_configured
from table_pagination import table_find, table_result
from qr_routing import effective_qr_kind
import csv
import io
import os
from datetime import datetime, timedelta
from typing import Optional, List
from fastapi import APIRouter, Request, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from core import (db, now, ser, oid, require_roles, store_access, authorize, effective_perms, audit, slugify,
                  rand_code, rate_limit, aware)
from routes_store import build_analytics

router = APIRouter(prefix="/api/stores/{store_id}")
staff = require_roles("super_admin", "store_admin")
LANGS = ("en", "hi", "gu")


@router.get("/permissions")
async def my_perms(store_id: str, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    return await effective_perms(store, user)


# ---------- catalogs ----------

class CatalogIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: str = Field(default="menu", pattern="^(menu|products|services|collection|gallery|packages)$")
    description: Optional[str] = Field(default="", max_length=500)
    translations: dict = Field(default_factory=dict)
    active: bool = True
    sort: int = 0


@router.get("/catalogs")
async def list_catalogs(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "catalogs")
    cats, total = await table_find(db.catalogs, {"store_id": store["_id"]}, [("sort", 1)], page, size, 50)
    counts = await (await aggregate_cursor(db.menu_items, [{"$match": {"store_id": store["_id"], "catalog_id": {"$in": [c["_id"] for c in cats]}}},
        {"$group": {"_id": "$catalog_id", "n": {"$sum": 1}}}])).to_list(len(cats) or 1)
    counts = {row["_id"]: row["n"] for row in counts}
    for c in cats:
        c["items"] = counts.get(c["_id"], 0)
    return table_result(cats, total, page, size)


@router.post("/catalogs")
async def add_catalog(store_id: str, body: CatalogIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "catalogs", "create")
    limit = ((store.get("subscription") or {}).get("limits") or {}).get("catalogs")
    if limit and await db.catalogs.count_documents({"store_id": store["_id"]}) >= limit:
        raise HTTPException(403, f"Your plan allows {limit} catalogs")
    doc = {**body.model_dump(), "store_id": store["_id"], "slug": slugify(body.name) or rand_code(6).lower(), "created_at": now()}
    if await db.catalogs.find_one({"store_id": store["_id"], "slug": doc["slug"]}):
        doc["slug"] = f"{doc['slug']}-{rand_code(4).lower()}"
    doc["_id"] = (await db.catalogs.insert_one(doc)).inserted_id
    await audit(user, "catalog.create", "catalog", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.patch("/catalogs/{cid}")
async def edit_catalog(store_id: str, cid: str, body: CatalogIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "catalogs", "edit")
    r = await db.catalogs.find_one_and_update({"_id": oid(cid), "store_id": store["_id"]}, {"$set": body.model_dump()},
                                             return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Catalog not found")
    await audit(user, "catalog.update", "catalog", cid, store["_id"], request=request)
    return ser(r)


@router.delete("/catalogs/{cid}")
async def del_catalog(store_id: str, cid: str, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "catalogs", "delete")
    if await db.menu_items.count_documents({"store_id": store["_id"], "catalog_id": oid(cid)}):
        raise HTTPException(409, "Move or delete the items in this catalog first")
    await db.catalogs.delete_one({"_id": oid(cid), "store_id": store["_id"]})
    await db.menu_categories.update_many({"store_id": store["_id"], "catalog_id": oid(cid)}, {"$set": {"catalog_id": None}})
    await audit(user, "catalog.delete", "catalog", cid, store["_id"], request=request)
    return {"ok": True}


# ---------- review topics & AI settings ----------

class AiIn(BaseModel):
    mode: str = Field(pattern="^(manual|ai|hybrid|disabled)$")
    daily_limit: int = Field(default=100, ge=0, le=10000)
    monthly_limit: int = Field(default=1500, ge=0, le=200000)
    monthly_budget_usd: float = Field(default=5, ge=0, le=10000)
    max_regenerations: int = Field(default=3, ge=0, le=20)
    max_tokens: int = Field(default=350, ge=60, le=1200)


def month_start():
    t = now()
    return t.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def ai_usage_summary(store_id):
    t0 = now().replace(hour=0, minute=0, second=0, microsecond=0)
    pipe = [{"$match": {"store_id": store_id, "created_at": {"$gte": month_start()}}},
            {"$group": {"_id": None, "n": {"$sum": 1}, "tokens": {"$sum": "$tokens"}, "cost": {"$sum": "$cost_usd"},
                        "errors": {"$sum": {"$cond": ["$ok", 0, 1]}}}}]
    m = (await (await aggregate_cursor(db.ai_usage_events, pipe)).to_list(1)) or [{"n": 0, "tokens": 0, "cost": 0, "errors": 0}]
    m = m[0]
    m.pop("_id", None)
    m["today"] = await db.ai_usage_events.count_documents({"store_id": store_id, "created_at": {"$gte": t0}})
    return m


@router.get("/ai")
async def get_ai(store_id: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "ai")
    topics = await db.review_topics.find({"$or": [{"store_ids": store["_id"]}, {"store_ids": {"$size": 0}, "industry": {"$in": [None, "", store.get("industry")]}}]}).to_list(200)
    return {"settings": store.get("ai") or {"mode": "manual"}, "usage": await ai_usage_summary(store["_id"]),
            "configured": ai_configured(), "model": os.environ.get("AI_MODEL"), "topics": ser(topics)}


@router.put("/ai")
async def put_ai(store_id: str, body: AiIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "ai", "configure")
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"ai": body.model_dump()}})
    await audit(user, "ai.settings", "store", store["_id"], store["_id"], body.model_dump(), request)
    return {"ok": True}


# ---------- feedback ----------

STATUSES = ["new", "open", "in_progress", "awaiting_customer", "resolved", "closed"]


class FbUpdate(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(new|open|in_progress|awaiting_customer|resolved|closed)$")
    assigned_to: Optional[str] = Field(default=None, max_length=120)
    reply: Optional[str] = Field(default=None, max_length=2000)
    note: Optional[str] = Field(default=None, max_length=2000)


@router.get("/feedback")
async def list_feedback(store_id: str, status: str = "", category: str = "", user: dict = Depends(staff)):
    store = await authorize(store_id, user, "feedback")
    q = {"store_id": store["_id"]}
    if status:
        q["status"] = status
    if category:
        q["category"] = category
    items = await db.feedback_tickets.find(q, {"access_key": 0}).sort("updated_at", -1).to_list(300)
    cats = await (await aggregate_cursor(db.feedback_tickets, [{"$match": {"store_id": store["_id"]}}, {"$group": {"_id": "$category", "n": {"$sum": 1}}}])).to_list(50)
    return {"items": ser(items), "categories": {c["_id"]: c["n"] for c in cats}}


@router.patch("/feedback/{tid}")
async def update_feedback(store_id: str, tid: str, body: FbUpdate, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "feedback", "manage")
    st, push = {"updated_at": now()}, []
    if body.status:
        st["status"] = body.status
    if body.assigned_to is not None:
        st["assigned_to"] = body.assigned_to
    if body.reply:
        push.append({"by": "store", "name": user.get("name"), "text": body.reply, "internal": False, "at": now()})
        st.setdefault("status", "awaiting_customer")
    if body.note:
        push.append({"by": "store", "name": user.get("name"), "text": body.note, "internal": True, "at": now()})
    upd = {"$set": st}
    if push:
        upd["$push"] = {"messages": {"$each": push}}
    r = await db.feedback_tickets.find_one_and_update({"_id": oid(tid), "store_id": store["_id"]}, upd,
                                                     projection={"access_key": 0}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Ticket not found")
    if body.reply and r.get("customer_id"):
        await db.notifications.insert_one({"customer_id": r["customer_id"], "store_id": store["_id"], "title": "Reply to your feedback",
                                           "body": body.reply[:200], "read": False, "created_at": now()})
    await audit(user, "feedback.update", "feedback", tid, store["_id"], {"status": body.status}, request)
    return ser(r)


# ---------- offers ----------

class OfferIn(BaseModel):
    points_on_claim: int = Field(default=0, ge=0, le=100000)
    title: str = Field(min_length=2, max_length=100)
    description: Optional[str] = Field(default="", max_length=600)
    translations: dict = Field(default_factory=dict)
    kind: str = Field(pattern="^(percent|fixed|freebie|package)$")
    value: float = Field(default=0, ge=0)
    eligibility: str = Field(default="all", pattern="^(all|loyalty|returning|birthday|specific)$")
    customer_emails: List[str] = Field(default_factory=list, max_length=500)
    product_ids: List[str] = Field(default_factory=list, max_length=100)
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    max_redemptions: Optional[int] = Field(default=None, ge=1)
    per_customer_limit: int = Field(default=1, ge=1, le=100)
    terms: Optional[str] = Field(default="", max_length=1000)
    image_url: Optional[str] = Field(default=None, max_length=600)
    active: bool = True


@router.get("/offers")
async def list_offers(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers")
    offers, total = await table_find(db.offers, {"store_id": store["_id"]}, [("created_at", -1)], page, size, 200)
    counts = await (await aggregate_cursor(db.offer_redemptions, [{"$match": {"store_id": store["_id"], "offer_id": {"$in": [o["_id"] for o in offers]}}},
        {"$group": {"_id": "$offer_id", "claimed": {"$sum": 1}, "redeemed": {"$sum": {"$cond": [{"$eq": ["$status", "redeemed"]}, 1, 0]}}}}])).to_list(len(offers) or 1)
    counts = {row["_id"]: row for row in counts}
    for o in offers:
        o["claimed"] = counts.get(o["_id"], {}).get("claimed", 0)
        o["redeemed"] = counts.get(o["_id"], {}).get("redeemed", 0)
    return table_result(offers, total, page, size)


@router.post("/offers")
async def add_offer(store_id: str, body: OfferIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers", "create")
    doc = {**body.model_dump(), "customer_emails": [e.lower().strip() for e in body.customer_emails], "store_id": store["_id"], "created_at": now()}
    doc["_id"] = (await db.offers.insert_one(doc)).inserted_id
    await audit(user, "offer.create", "offer", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.patch("/offers/{oid_}")
async def edit_offer(store_id: str, oid_: str, body: OfferIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers", "edit")
    r = await db.offers.find_one_and_update({"_id": oid(oid_), "store_id": store["_id"]}, {"$set": body.model_dump()}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Offer not found")
    await audit(user, "offer.update", "offer", oid_, store["_id"], request=request)
    return ser(r)


@router.delete("/offers/{oid_}")
async def del_offer(store_id: str, oid_: str, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers", "delete")
    await db.offers.update_one({"_id": oid(oid_), "store_id": store["_id"]}, {"$set": {"active": False, "archived": True}})
    await audit(user, "offer.archive", "offer", oid_, store["_id"], request=request)
    return {"ok": True}


class RedeemIn(BaseModel):
    code: str = Field(min_length=4, max_length=12)


@router.post("/offers/redeem")
async def redeem_offer(store_id: str, body: RedeemIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers", "manage")
    await rate_limit(f"redeem:{user['_id']}", 60, 60)
    r = await db.offer_redemptions.find_one_and_update(
        {"store_id": store["_id"], "code": body.code.upper().strip(), "status": "issued", "expires_at": {"$gt": now()}},
        {"$set": {"status": "redeemed", "redeemed_at": now(), "redeemed_by": user["_id"]}}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Code is invalid, expired or already redeemed")
    await audit(user, "offer.redeem", "offer_redemption", r["_id"], store["_id"], {"code": r["code"]}, request)
    customer = await db.users.find_one({"_id": r["customer_id"]}, {"name": 1, "email": 1, "phone": 1})
    return {**ser(r), "customer": ser(customer or {})}


@router.get("/offers/claims")
async def offer_claims(store_id: str, page: int = 1, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers")
    if page < 1 or size < 1 or size > 100:
        raise HTTPException(422, "Invalid pagination")
    claims, total = await table_find(db.offer_redemptions, {"store_id": store["_id"]}, [("created_at", -1), ("_id", -1)], page, size)
    ids = [r["customer_id"] for r in claims]
    users = {u["_id"]: u for u in await db.users.find({"_id": {"$in": ids}}, {"name": 1, "email": 1, "phone": 1}).to_list(size)}
    accounts = {a["customer_id"]: a for a in await db.loyalty_accounts.find({"store_id": store["_id"], "customer_id": {"$in": ids}}).to_list(size)}
    rows = [{**r, "customer": users.get(r["customer_id"], {}), "balance": accounts.get(r["customer_id"], {}).get("points", 0)} for r in claims]
    return {"items": ser(rows), "total": total}


@router.get("/offers/accounts")
async def offer_customer_balances(store_id: str, page: int = 1, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "offers")
    if page < 1 or size < 1 or size > 100:
        raise HTTPException(422, "Invalid pagination")
    accounts, total = await table_find(db.loyalty_accounts, {"store_id": store["_id"]}, [("updated_at", -1), ("_id", -1)], page, size)
    ids = [a["customer_id"] for a in accounts]
    users = {u["_id"]: u for u in await db.users.find({"_id": {"$in": ids}}, {"name": 1, "email": 1, "phone": 1}).to_list(size)}
    return {"items": ser([{**a, "customer": users.get(a["customer_id"], {})} for a in accounts]), "total": total}


# ---------- loyalty points ----------

class LoyaltyCfg(BaseModel):
    points_enabled: bool = True
    points_per_visit: int = Field(default=10, ge=0, le=10000)
    points_per_100: int = Field(default=5, ge=0, le=10000)
    birthday_points: int = Field(default=50, ge=0, le=10000)
    tiers: List[dict] = Field(default_factory=lambda: [{"name": "Silver", "min": 0}, {"name": "Gold", "min": 500}, {"name": "Platinum", "min": 1500}])
    milestones: List[dict] = Field(default_factory=lambda: [{"visits": 5, "points": 50}, {"visits": 10, "points": 120}])


class AwardIn(BaseModel):
    customer_email: str = Field(max_length=120)
    kind: str = Field(pattern="^(visit|purchase|adjust)$")
    amount: float = Field(default=0, ge=-100000, le=10000000)
    idempotency_key: str = Field(min_length=8, max_length=64)
    note: Optional[str] = Field(default="", max_length=200)


def tier_for(cfg, lifetime):
    name = None
    for t in sorted(cfg.get("tiers") or [], key=lambda x: x.get("min", 0)):
        if lifetime >= t.get("min", 0):
            name = t.get("name")
    return name


async def post_points(store, customer_id, kind, points, key, note, actor=None, visit=False):
    try:
        await db.loyalty_transactions.insert_one({"store_id": store["_id"], "customer_id": customer_id, "kind": kind, "points": points,
                                                  "key": key, "note": note, "actor_id": actor, "created_at": now()})
    except DuplicateKeyError:
        return None
    inc = {"points": points, "lifetime_points": max(points, 0)}
    if visit:
        inc["visits"] = 1
    acc = await db.loyalty_accounts.find_one_and_update(
        {"store_id": store["_id"], "customer_id": customer_id},
        {"$inc": inc, "$set": {"last_visit_at": now()} if visit else {"updated_at": now()}, "$setOnInsert": {"joined_at": now()}},
        upsert=True, return_document=ReturnDocument.AFTER)
    cfg = store.get("loyalty_config") or {}
    await db.loyalty_accounts.update_one({"_id": acc["_id"]}, {"$set": {"tier": tier_for(cfg, acc.get("lifetime_points", 0))}})
    if visit:
        for m in cfg.get("milestones") or []:
            if acc.get("visits") == m.get("visits"):
                await post_points(store, customer_id, "milestone", int(m.get("points", 0)), f"ms:{customer_id}:{m['visits']}", f"{m['visits']} visits")
    return ser(acc)


@router.get("/loyalty")
async def loyalty(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "points")
    accs, total = await table_find(db.loyalty_accounts, {"store_id": store["_id"]}, [("updated_at", -1)], page, size, 500)
    users = {u["_id"]: u for u in await db.users.find({"_id": {"$in": [a["customer_id"] for a in accs]}}, {"email": 1, "name": 1}).to_list(500)}
    for a in accs:
        a["email"] = users.get(a["customer_id"], {}).get("email")
        a["name"] = users.get(a["customer_id"], {}).get("name")
    txns = await db.loyalty_transactions.find({"store_id": store["_id"]}).sort("created_at", -1).limit(50).to_list(50)
    return {"config": store.get("loyalty_config") or LoyaltyCfg().model_dump(), "accounts": ser(accs), "total": total, "transactions": ser(txns)}


@router.put("/loyalty/config")
async def loyalty_cfg(store_id: str, body: LoyaltyCfg, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "points", "configure")
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"loyalty_config": body.model_dump()}})
    await audit(user, "loyalty.config", "store", store["_id"], store["_id"], request=request)
    return {"ok": True}


@router.post("/loyalty/award")
async def award(store_id: str, body: AwardIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "points", "manage")
    cust = await db.users.find_one({"email": body.customer_email.lower().strip(), "role": "customer"})
    if not cust:
        raise HTTPException(404, "No customer account with this email")
    cfg = store.get("loyalty_config") or LoyaltyCfg().model_dump()
    if body.kind == "visit":
        pts = int(cfg.get("points_per_visit", 0))
    elif body.kind == "purchase":
        pts = int(body.amount // 100 * cfg.get("points_per_100", 0))
    else:
        pts = int(body.amount)
    acc = await post_points(store, cust["_id"], body.kind, pts, f"{store['_id']}:{body.idempotency_key}", body.note, user["_id"],
                            visit=body.kind in ("visit", "purchase"))
    if acc is None:
        raise HTTPException(409, "This transaction was already recorded")
    await audit(user, f"loyalty.{body.kind}", "loyalty_account", acc["id"], store["_id"], {"points": pts}, request)
    return {"ok": True, "points_added": pts, "account": acc}


# ---------- customers & team ----------

@router.get("/customers")
async def customers(store_id: str, export: str = "", user: dict = Depends(staff)):
    store = await authorize(store_id, user, "customers", "export" if export else "view")
    ids = set()
    for coll in ("stamp_cards", "loyalty_accounts", "customer_prefs", "stamp_requests"):
        ids |= set(await db[coll].distinct("customer_id", {"store_id": store["_id"]}))
    users = await db.users.find({"_id": {"$in": list(ids)}}, {"email": 1, "name": 1, "created_at": 1}).to_list(5000)
    accs = {a["customer_id"]: a for a in await db.loyalty_accounts.find({"store_id": store["_id"]}).to_list(5000)}
    cards = {c["customer_id"]: c for c in await db.stamp_cards.find({"store_id": store["_id"]}).to_list(5000)}
    rows = [{"id": str(u["_id"]), "email": u["email"], "name": u.get("name"), "points": accs.get(u["_id"], {}).get("points", 0),
             "visits": accs.get(u["_id"], {}).get("visits", 0), "tier": accs.get(u["_id"], {}).get("tier"),
             "stamps": cards.get(u["_id"], {}).get("stamps"), "last_visit_at": ser(accs.get(u["_id"], {}).get("last_visit_at"))} for u in users]
    if export:
        return csv_response(rows, f"customers-{store['slug']}.csv")
    return rows


@router.get("/team")
async def team(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "team")
    ms, total = await table_find(db.store_memberships, {"store_id": store["_id"]}, [("_id", -1)], page, size, 100)
    us = {u["_id"]: u for u in await db.users.find({"_id": {"$in": [m["user_id"] for m in ms]}}, {"email": 1, "name": 1}).to_list(100)}
    rows = [{"user_id": str(m["user_id"]), "email": us.get(m["user_id"], {}).get("email"), "name": us.get(m["user_id"], {}).get("name"),
             "role": m.get("role") or "owner", "service_permissions": m.get("service_permissions", {})} for m in ms]
    return table_result(rows, total, page, size)


class RoleIn(BaseModel):
    role: str = Field(pattern="^(owner|manager|staff)$")


@router.patch("/team/{uid}")
async def set_role(store_id: str, uid: str, body: RoleIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "team", "manage")
    if str(user["_id"]) == uid:
        raise HTTPException(400, "You cannot change your own role")
    r = await db.store_memberships.update_one({"store_id": store["_id"], "user_id": oid(uid)}, {"$set": {"role": body.role}})
    if not r.matched_count:
        raise HTTPException(404, "Member not found")
    await audit(user, "team.role", "user", uid, store["_id"], {"role": body.role}, request)
    return {"ok": True}


# ---------- homepage builder ----------

SECTIONS = ["offers", "featured", "catalogs", "review_cta", "loyalty", "booking", "gallery", "info"]


class HomeIn(BaseModel):
    sections: List[dict] = Field(max_length=20)


@router.put("/homepage")
async def homepage(store_id: str, body: HomeIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "homepage", "edit")
    clean = [{"key": s["key"], "visible": bool(s.get("visible", True))} for s in body.sections if s.get("key") in SECTIONS]
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"home_sections": clean}})
    await audit(user, "homepage.update", "store", store["_id"], store["_id"], request=request)
    return {"sections": clean}


# ---------- dynamic QR ----------

class QrIn(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    kind: str = Field(pattern="^(store|review|menu|catalog|product|feedback|offer|loyalty|table|counter|campaign|booking)$")
    target: str = Field(default="", max_length=200, pattern=r"^[a-z0-9/_\-]*$")
    source: Optional[str] = Field(default="", max_length=40)
    campaign: Optional[str] = Field(default="", max_length=60)
    template: str = Field(default="classic", pattern="^(classic|bold|minimal)$")
    active: bool = True


@router.get("/qr-links")
async def qr_links(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "qr")
    links, total = await table_find(db.qr_links, {"store_id": store["_id"]}, [("created_at", -1)], page, size, 300)
    counts = {x["_id"]: x["n"] for x in await (await aggregate_cursor(db.analytics_events, [
        {"$match": {"store_id": store["_id"], "type": "qr_scan", "meta.code": {"$in": [link["code"] for link in links]}}}, {"$group": {"_id": "$meta.code", "n": {"$sum": 1}}}])).to_list(len(links) or 1)}
    for l in links:
        l["kind"] = effective_qr_kind(l)
        l["scans"] = counts.get(l["code"], 0)
    return table_result(links, total, page, size)


@router.post("/qr-links")
async def add_qr(store_id: str, body: QrIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "qr", "create")
    doc = {**body.model_dump(), "store_id": store["_id"], "code": rand_code(8), "created_at": now()}
    for attempt in range(5):
        try:
            doc["_id"] = (await db.qr_links.insert_one(doc)).inserted_id
            break
        except DuplicateKeyError:
            if attempt == 4:
                raise HTTPException(409, "Could not allocate a unique QR code. Please retry.")
            doc["code"] = rand_code(8)
    await audit(user, "qr.create", "qr_link", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.patch("/qr-links/{qid}")
async def edit_qr(store_id: str, qid: str, body: QrIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "qr", "edit")
    r = await db.qr_links.find_one_and_update({"_id": oid(qid), "store_id": store["_id"]}, {"$set": body.model_dump()}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "QR not found")
    await audit(user, "qr.update", "qr_link", qid, store["_id"], {"target": body.target}, request)
    return ser(r)


@router.delete("/qr-links/{qid}")
async def del_qr(store_id: str, qid: str, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "qr", "delete")
    await db.qr_links.update_one({"_id": oid(qid), "store_id": store["_id"]}, {"$set": {"active": False}})
    await audit(user, "qr.disable", "qr_link", qid, store["_id"], request=request)
    return {"ok": True}


# ---------- bookings ----------

class BookingUpd(BaseModel):
    status: str = Field(pattern="^(requested|confirmed|declined|completed|cancelled)$")
    note: Optional[str] = Field(default="", max_length=500)


@router.get("/bookings/count")
async def booking_request_count(store_id: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "bookings")
    count = await db.bookings.count_documents({"store_id": store["_id"], "status": "requested"})
    return {"count": count}


@router.get("/bookings")
async def bookings(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "bookings")
    rows, total = await table_find(db.bookings, {"store_id": store["_id"]}, [("preferred_at", -1)], page, size, 300)
    return table_result(rows, total, page, size)


@router.patch("/bookings/{bid}")
async def upd_booking(store_id: str, bid: str, body: BookingUpd, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "bookings", "manage")
    r = await db.bookings.find_one_and_update({"_id": oid(bid), "store_id": store["_id"]},
                                             {"$set": {"status": body.status, "store_note": body.note, "updated_at": now()}}, return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Booking not found")
    if r.get("customer_id"):
        await db.notifications.insert_one({"customer_id": r["customer_id"], "store_id": store["_id"], "title": f"Booking {body.status}",
                                           "body": body.note or r.get("service", ""), "read": False, "created_at": now()})
    await audit(user, "booking.update", "booking", bid, store["_id"], {"status": body.status}, request)
    return ser(r)


# ---------- campaigns ----------

class CampaignIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    type: str = Field(pattern="^(welcome|enroll_followup|birthday|reward_expiry|service_followup|new_product|inactive|milestone|custom)$")
    channel: str = Field(pattern="^(in_app|email|whatsapp|sms)$")
    segment: str = Field(default="all", pattern="^(all|loyalty|inactive|birthday_month|new)$")
    inactive_days: int = Field(default=30, ge=7, le=365)
    title: str = Field(min_length=2, max_length=100)
    body: str = Field(min_length=2, max_length=1000)
    schedule_at: Optional[datetime] = None


async def audience(store, c):
    q = {"store_id": store["_id"], "consent": True, f"marketing.{c['channel']}": True}
    prefs = await db.customer_prefs.find(q).to_list(20000)
    ids = [p["customer_id"] for p in prefs]
    accs = {a["customer_id"]: a for a in await db.loyalty_accounts.find({"store_id": store["_id"], "customer_id": {"$in": ids}}).to_list(20000)}
    out = []
    for p in prefs:
        a = accs.get(p["customer_id"])
        seg = c.get("segment", "all")
        if seg == "loyalty" and not a:
            continue
        if seg == "inactive" and (not a or not a.get("last_visit_at") or aware(a["last_visit_at"]) > now() - timedelta(days=c.get("inactive_days", 30))):
            continue
        if seg == "birthday_month" and (p.get("birthday") or "")[5:7] != f"{now().month:02d}":
            continue
        if seg == "new" and aware(p.get("created_at") or now()) < now() - timedelta(days=14):
            continue
        out.append(p["customer_id"])
    return out


CHANNEL_ENV = {"email": "RESEND_API_KEY", "whatsapp": "WHATSAPP_TOKEN", "sms": "SMS_API_KEY"}


async def run_campaign(store, c):
    ids = await audience(store, c)
    limit = ((store.get("subscription") or {}).get("limits") or {}).get("campaign_messages", 2000)
    sent_month = await db.delivery_logs.count_documents({"store_id": store["_id"], "status": "delivered", "created_at": {"$gte": month_start()}})
    delivered = skipped = 0
    for cid in ids:
        if await db.delivery_logs.find_one({"campaign_id": c["_id"], "customer_id": cid, "status": "delivered"}):
            continue
        if c["channel"] == "in_app" and sent_month + delivered < limit:
            await db.notifications.insert_one({"customer_id": cid, "store_id": store["_id"], "title": c["title"], "body": c["body"],
                                               "campaign_id": c["_id"], "read": False, "created_at": now()})
            status = "delivered"
            delivered += 1
        else:
            status = "limit_reached" if c["channel"] == "in_app" else ("provider_not_configured" if not os.environ.get(CHANNEL_ENV[c["channel"]]) else "queued_provider_pending")
            skipped += 1
        await db.delivery_logs.insert_one({"store_id": store["_id"], "campaign_id": c["_id"], "customer_id": cid, "channel": c["channel"],
                                           "status": status, "created_at": now()})
    await db.campaigns.update_one({"_id": c["_id"]}, {"$set": {"status": "completed", "ran_at": now(),
                                                              "stats": {"audience": len(ids), "delivered": delivered, "not_delivered": skipped}}})
    return {"audience": len(ids), "delivered": delivered, "not_delivered": skipped}


@router.get("/campaigns")
async def campaigns(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "marketing")
    rows, total = await table_find(db.campaigns, {"store_id": store["_id"]}, [("created_at", -1)], page, size, 200)
    return table_result(rows, total, page, size)


@router.post("/campaigns")
async def add_campaign(store_id: str, body: CampaignIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "marketing", "create")
    doc = {**body.model_dump(), "store_id": store["_id"], "status": "scheduled" if body.schedule_at else "draft", "created_at": now()}
    doc["_id"] = (await db.campaigns.insert_one(doc)).inserted_id
    await audit(user, "campaign.create", "campaign", doc["_id"], store["_id"], request=request)
    return ser(doc)


@router.get("/campaigns/{cid}/preview")
async def preview_campaign(store_id: str, cid: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "marketing")
    c = await db.campaigns.find_one({"_id": oid(cid), "store_id": store["_id"]})
    if not c:
        raise HTTPException(404, "Campaign not found")
    return {"audience": len(await audience(store, c)), "channel_ready": c["channel"] == "in_app" or bool(os.environ.get(CHANNEL_ENV[c["channel"]]))}


@router.post("/campaigns/{cid}/{action}")
async def campaign_action(store_id: str, cid: str, action: str, request: Request, user: dict = Depends(staff)):
    if action not in ("run", "pause", "resume"):
        raise HTTPException(404, "Unknown action")
    store = await authorize(store_id, user, "marketing", "publish" if action != "pause" else "unpublish")
    c = await db.campaigns.find_one({"_id": oid(cid), "store_id": store["_id"]})
    if not c:
        raise HTTPException(404, "Campaign not found")
    await audit(user, f"campaign.{action}", "campaign", cid, store["_id"], request=request)
    if action == "pause":
        await db.campaigns.update_one({"_id": c["_id"]}, {"$set": {"status": "paused"}})
        return {"status": "paused"}
    if action == "run" and c.get("status") == "completed":
        raise HTTPException(409, "This campaign has already been sent")
    if action == "resume":
        await db.campaigns.update_one({"_id": c["_id"]}, {"$set": {"status": "scheduled" if c.get("schedule_at") else "draft"}})
        return {"status": "resumed"}
    return await run_campaign(store, c)


@router.get("/campaigns/{cid}/logs")
async def campaign_logs(store_id: str, cid: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "marketing")
    logs = await (await aggregate_cursor(db.delivery_logs, [{"$match": {"store_id": store["_id"], "campaign_id": oid(cid)}},
                                             {"$group": {"_id": "$status", "n": {"$sum": 1}}}])).to_list(20)
    return {l["_id"]: l["n"] for l in logs}


# ---------- advanced analytics + export ----------

def csv_response(rows, filename):
    buf = io.StringIO()
    if rows:
        w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


async def v3_metrics(store, days, start, end):
    base = await build_analytics({"store_id": store["_id"]}, days, start, end, store.get("start_date") or store.get("created_at"),
                                 store.get("expiry_date"), store.get("timezone") or "Asia/Kolkata")
    from zoneinfo import ZoneInfo
    from datetime import date, time as dtime
    z = ZoneInfo(store.get("timezone") or "Asia/Kolkata")
    s, e = date.fromisoformat(base["range"]["start"]), date.fromisoformat(base["range"]["end"])
    since, until = datetime.combine(s, dtime.min, z), datetime.combine(e + timedelta(days=1), dtime.min, z)
    span = until - since
    rng = {"$gte": since, "$lt": until}
    sid = store["_id"]
    prev = await (await aggregate_cursor(db.analytics_events, [{"$match": {"store_id": sid, "created_at": {"$gte": since - span, "$lt": since}}},
                                                {"$group": {"_id": "$type", "n": {"$sum": 1}}}])).to_list(50)
    visits = await (await aggregate_cursor(db.loyalty_transactions, [{"$match": {"store_id": sid, "kind": {"$in": ["visit", "purchase"]}, "created_at": rng}},
                                                      {"$group": {"_id": "$customer_id", "n": {"$sum": 1}}}])).to_list(20000)
    stamp_v = await (await aggregate_cursor(db.stamp_transactions, [{"$match": {"store_id": sid, "created_at": rng}},
                                                     {"$group": {"_id": "$customer_id", "n": {"$sum": 1}}}])).to_list(20000)
    per = {}
    for v in visits + stamp_v:
        per[v["_id"]] = per.get(v["_id"], 0) + v["n"]
    fb = await (await aggregate_cursor(db.feedback_tickets, [{"$match": {"store_id": sid, "created_at": rng}}, {"$group": {"_id": "$category", "n": {"$sum": 1}}}])).to_list(50)
    qr = await (await aggregate_cursor(db.analytics_events, [{"$match": {"store_id": sid, "type": "qr_scan", "created_at": rng}},
                                              {"$group": {"_id": {"code": "$meta.code", "kind": "$meta.kind"}, "n": {"$sum": 1}}}])).to_list(200)
    items = await (await aggregate_cursor(db.analytics_events, [{"$match": {"store_id": sid, "type": "item_view", "created_at": rng}},
                                                 {"$group": {"_id": "$meta.item_id", "n": {"$sum": 1}}}, {"$sort": {"n": -1}}, {"$limit": 10}])).to_list(10)
    names = {str(i["_id"]): i["name"] for i in await db.menu_items.find({"store_id": sid}, {"name": 1}).to_list(2000)}
    ai = await (await aggregate_cursor(db.ai_usage_events, [{"$match": {"store_id": sid, "created_at": rng}},
                                             {"$group": {"_id": None, "n": {"$sum": 1}, "tokens": {"$sum": "$tokens"}, "cost": {"$sum": "$cost_usd"}}}])).to_list(1)
    return {**base,
            "previous": {x["_id"]: x["n"] for x in prev},
            "customers": {"new_loyalty": await db.loyalty_accounts.count_documents({"store_id": sid, "joined_at": rng}),
                          "new_cards": await db.stamp_cards.count_documents({"store_id": sid, "created_at": rng}),
                          "verified_visitors": len(per), "repeat_visitors": sum(1 for n in per.values() if n >= 2),
                          "repeat_rate": round(100 * sum(1 for n in per.values() if n >= 2) / len(per), 1) if per else 0},
            "loyalty": {"points_txns": await db.loyalty_transactions.count_documents({"store_id": sid, "created_at": rng}),
                        "stamps": await db.stamp_transactions.count_documents({"store_id": sid, "type": "stamp", "created_at": rng}),
                        "rewards_redeemed": await db.stamp_transactions.count_documents({"store_id": sid, "type": "redeem", "created_at": rng})},
            "offers": {"claimed": await db.offer_redemptions.count_documents({"store_id": sid, "created_at": rng}),
                       "redeemed": await db.offer_redemptions.count_documents({"store_id": sid, "redeemed_at": rng})},
            "feedback": {x["_id"] or "other": x["n"] for x in fb},
            "marketing": {"delivered": await db.delivery_logs.count_documents({"store_id": sid, "status": "delivered", "created_at": rng}),
                          "not_delivered": await db.delivery_logs.count_documents({"store_id": sid, "status": {"$ne": "delivered"}, "created_at": rng})},
            "qr": [{"code": x["_id"].get("code"), "kind": x["_id"].get("kind"), "scans": x["n"]} for x in qr],
            "top_items": [{"item": names.get(str(x["_id"]), "Removed item"), "views": x["n"]} for x in items],
            "ai": (ai[0] if ai else {"n": 0, "tokens": 0, "cost": 0}) | {"_id": None},
            "bookings": await db.bookings.count_documents({"store_id": sid, "created_at": rng})}


@router.get("/analytics/v3")
async def analytics_v3(store_id: str, days: int = 30, start: Optional[str] = None, end: Optional[str] = None, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "analytics")
    out = await v3_metrics(store, days, start, end)
    out["ai"].pop("_id", None)
    return out


@router.get("/analytics/export")
async def analytics_export(store_id: str, fmt: str = "csv", days: int = 30, start: Optional[str] = None, end: Optional[str] = None,
                           user: dict = Depends(staff)):
    store = await authorize(store_id, user, "analytics", "export")
    m = await v3_metrics(store, days, start, end)
    rows = [{"date": r["date"], **{k: v for k, v in r.items() if k != "date"}} for r in m["series"]]
    summary = [("range", f"{m['range']['start']} to {m['range']['end']}"), *[(k, v) for k, v in m["totals"].items()],
               ("repeat_rate_pct", m["customers"]["repeat_rate"]), ("offers_redeemed", m["offers"]["redeemed"])]
    if fmt == "xlsx":
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.title = "Daily"
        if rows:
            ws.append(list(rows[0].keys()))
            for r in rows:
                ws.append(list(r.values()))
        s2 = wb.create_sheet("Summary")
        for k, v in summary:
            s2.append([k, v])
        buf = io.BytesIO()
        wb.save(buf)
        return StreamingResponse(iter([buf.getvalue()]), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                 headers={"Content-Disposition": f'attachment; filename="analytics-{store["slug"]}.xlsx"'})
    return csv_response(rows, f"analytics-{store['slug']}.csv")


# ---------- billing (store view) ----------

@router.get("/billing")
async def billing(store_id: str, page: int | None = None, size: int = 20, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "subscription")
    from core import sub_state
    invoices, total = await table_find(db.invoices, {"store_id": store["_id"]}, [("created_at", -1)], page, size, 100)
    plans = await db.plans.find({"active": True}).sort("monthly_price", 1).to_list(20)
    return {"subscription": ser(store.get("subscription") or {"status": "legacy"}), "state": sub_state(store),
            "invoices": ser(invoices), "total": total, "plans": ser(plans), "razorpay_ready": bool(os.environ.get("RAZORPAY_KEY_ID") and os.environ.get("RAZORPAY_KEY_SECRET"))}
