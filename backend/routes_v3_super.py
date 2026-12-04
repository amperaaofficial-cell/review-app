from mongo_driver import aggregate_cursor, database_session
from ai_provider import ai_configured, generate_text
from deployment_config import staging_database
from table_pagination import table_find, table_result, table_window
import hashlib
import hmac
import json
import os
import secrets
from datetime import timedelta
from typing import Optional, List
from fastapi import APIRouter, Request, Depends, HTTPException, BackgroundTasks
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field
import httpx
import jwt

from core import (db, now, ser, oid, require_roles, store_access, authorize, audit, MODULES, ACTIONS, FEATURES, add_months,
                  rand_code, aware, sub_state)

router = APIRouter(prefix="/api")
sa = require_roles("super_admin")
staff = require_roles("super_admin", "store_admin")


# ---------- permission locks ----------

class LocksIn(BaseModel):
    action_permissions: dict


@router.put("/super/stores/{store_id}/permissions")
async def put_locks(store_id: str, body: LocksIn, request: Request, user: dict = Depends(sa)):
    store = await store_access(store_id, user)
    clean = {m: {a: False for a, v in (acts or {}).items() if a in ACTIONS and v is False}
             for m, acts in body.action_permissions.items() if m in MODULES}
    clean = {m: v for m, v in clean.items() if v}
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"action_permissions": clean}})
    await audit(user, "store.permissions", "store", store["_id"], store["_id"], {"locks": clean}, request)
    return {"action_permissions": clean, "modules": list(MODULES), "actions": ACTIONS}


@router.get("/super/permission-schema")
async def schema(user: dict = Depends(sa)):
    return {"modules": MODULES, "actions": ACTIONS, "features": FEATURES}


# ---------- plans & subscriptions ----------

class PlanIn(BaseModel):
    key: str = Field(pattern="^[a-z0-9_-]{2,30}$")
    name: str = Field(min_length=2, max_length=60)
    monthly_price: float = Field(ge=0)
    annual_price: float = Field(ge=0)
    currency: str = Field(default="INR", max_length=5)
    trial_days: int = Field(default=14, ge=0, le=90)
    features: dict = Field(default_factory=dict)
    limits: dict = Field(default_factory=dict)
    active: bool = True


@router.get("/super/plans")
async def plans(page: int | None = None, size: int = 20, user: dict = Depends(sa)):
    rows, total = await table_find(db.plans, {}, [("monthly_price", 1)], page, size, 50)
    return table_result(rows, total, page, size)


@router.post("/super/plans")
async def upsert_plan(body: PlanIn, request: Request, user: dict = Depends(sa)):
    d = body.model_dump()
    d["features"] = {k: bool(v) for k, v in d["features"].items() if k in FEATURES}
    await db.plans.update_one({"key": body.key}, {"$set": {**d, "updated_at": now()}, "$setOnInsert": {"created_at": now()}}, upsert=True)
    await audit(user, "plan.upsert", "plan", body.key, request=request)
    return ser(await db.plans.find_one({"key": body.key}))


class SubIn(BaseModel):
    plan_key: str
    cycle: str = Field(pattern="^(monthly|annual)$")
    status: str = Field(pattern="^(trial|active|legacy|cancelled)$")
    grace_days: int = Field(default=7, ge=0, le=60)
    apply_features: bool = False
    ends_at: Optional[str] = None


@router.put("/super/stores/{store_id}/subscription")
async def set_sub(store_id: str, body: SubIn, request: Request, user: dict = Depends(sa)):
    store = await store_access(store_id, user)
    plan = await db.plans.find_one({"key": body.plan_key})
    if not plan and body.plan_key != "legacy":
        raise HTTPException(404, "Plan not found")
    t = now()
    from datetime import datetime
    if body.plan_key == "legacy" and body.status != "legacy":
        raise HTTPException(422, "The Legacy plan must use the 'legacy' status")
    try:
        custom_end = datetime.fromisoformat(body.ends_at) if body.ends_at else None
    except ValueError:
        raise HTTPException(422, "ends_at must be an ISO date")
    ends = custom_end if custom_end else (t + timedelta(days=plan.get("trial_days", 14)) if body.status == "trial" and plan
                                                                     else add_months(t, 12 if body.cycle == "annual" else 1))
    sub = {"plan_key": body.plan_key, "plan_name": plan["name"] if plan else "Legacy", "cycle": body.cycle, "status": body.status,
           "grace_days": body.grace_days, "started_at": t, "ends_at": aware(ends) if body.status != "legacy" else None,
           "limits": (plan or {}).get("limits", {})}
    upd = {"subscription": sub}
    if body.apply_features and plan:
        upd["features"] = {**(store.get("features") or {}), **plan.get("features", {})}
    await db.stores.update_one({"_id": store["_id"]}, {"$set": upd})
    await audit(user, "subscription.set", "store", store["_id"], store["_id"], {"plan": body.plan_key, "status": body.status}, request)
    return ser(sub)


class PaymentIn(BaseModel):
    amount: float = Field(gt=0)
    method: str = Field(pattern="^(cash|bank_transfer|upi|cheque|other)$")
    reference: Optional[str] = Field(default="", max_length=100)
    extend_cycle: bool = True


async def make_invoice(store, amount, method, reference, status="paid", meta=None, session=None):
    sub = store.get("subscription") or {}
    n = await db.counters.find_one_and_update({"_id": "invoice"}, {"$inc": {"n": 1}}, upsert=True, return_document=True, session=session)
    doc = {"store_id": store["_id"], "number": f"AMP-{now().year}-{n['n']:05d}", "amount": amount, "currency": "INR", "status": status,
           "method": method, "reference": reference, "plan": sub.get("plan_name"), "cycle": sub.get("cycle"), "meta": meta or {}, "created_at": now()}
    doc["_id"] = (await db.invoices.insert_one(doc, session=session)).inserted_id
    return doc


async def extend(store, session=None):
    sub = store.get("subscription") or {}
    base = max(aware(sub["ends_at"]), now()) if sub.get("ends_at") else now()
    sub.update(status="active", ends_at=add_months(base, 12 if sub.get("cycle") == "annual" else 1), renewed_at=now())
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"subscription": sub}}, session=session)


@router.post("/super/stores/{store_id}/payments")
async def record_payment(store_id: str, body: PaymentIn, request: Request, user: dict = Depends(sa)):
    store = await store_access(store_id, user)
    inv = await make_invoice(store, body.amount, body.method, body.reference)
    if body.extend_cycle and (store.get("subscription") or {}).get("status") not in (None, "legacy"):
        await extend(store)
    await audit(user, "payment.manual", "invoice", inv["_id"], store["_id"], {"amount": body.amount}, request)
    return {"id": str(inv["_id"]), "number": inv["number"]}


@router.get("/stores/{store_id}/invoices/{iid}")
async def invoice_html(store_id: str, iid: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "subscription")
    i = await db.invoices.find_one({"_id": oid(iid), "store_id": store["_id"]})
    if not i:
        raise HTTPException(404, "Invoice not found")
    from html import escape as e
    return HTMLResponse(f"""<html><head><title>{e(i['number'])}</title><style>body{{font-family:sans-serif;max-width:640px;margin:40px auto;color:#0F172A}}td{{padding:6px 0}}</style></head>
<body><h2>Amperaa — Technology And Brand Solutions</h2><p>Invoice <b>{e(i['number'])}</b> · {i['created_at']:%d %b %Y}</p><hr/>
<p>Billed to: <b>{e(store['name'])}</b></p><table><tr><td>Plan</td><td>{e(str(i.get('plan') or '-'))} ({e(str(i.get('cycle') or '-'))})</td></tr>
<tr><td>Amount</td><td><b>{e(i['currency'])} {i['amount']:,.2f}</b></td></tr><tr><td>Status</td><td>{e(i['status'])}</td></tr>
<tr><td>Method</td><td>{e(i['method'])} {e(i.get('reference') or '')}</td></tr></table><p style="margin-top:40px;font-size:12px"><a href="https://amperaa.com" style="color:#64748B;text-decoration:none">https://amperaa.com</a></p>
<script>window.print()</script></body></html>""")


# ---------- Razorpay ----------

def rzp():
    k, s = os.environ.get("RAZORPAY_KEY_ID"), os.environ.get("RAZORPAY_KEY_SECRET")
    if not (k and s):
        raise HTTPException(503, "Razorpay is not configured yet (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)")
    return k, s


class OrderIn(BaseModel):
    plan_key: str
    cycle: str = Field(pattern="^(monthly|annual)$")


@router.post("/stores/{store_id}/billing/razorpay/order")
async def rzp_order(store_id: str, body: OrderIn, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "subscription", "manage")
    k, s = rzp()
    plan = await db.plans.find_one({"key": body.plan_key, "active": True})
    if not plan:
        raise HTTPException(404, "Plan not found")
    amount = int(round((plan["annual_price"] if body.cycle == "annual" else plan["monthly_price"]) * 100))
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.post("https://api.razorpay.com/v1/orders", auth=(k, s),
                         json={"amount": amount, "currency": plan.get("currency", "INR"), "receipt": rand_code(10),
                               "notes": {"store_id": str(store["_id"]), "plan_key": plan["key"], "cycle": body.cycle}})
    if r.status_code >= 300:
        raise HTTPException(502, "Razorpay rejected the order request")
    o = r.json()
    await db.payment_orders.insert_one({"order_id": o["id"], "store_id": store["_id"], "plan_key": plan["key"], "cycle": body.cycle,
                                        "amount": amount, "status": "created", "created_at": now()})
    return {"order_id": o["id"], "amount": amount, "currency": o["currency"], "key_id": k, "name": plan["name"]}


async def settle(order_id, payment_id):
    async def apply(session):
        po = await db.payment_orders.find_one_and_update({"order_id": order_id, "status": "created"},
            {"$set": {"status": "paid", "payment_id": payment_id, "paid_at": now()}}, session=session)
        if not po:
            return False
        store = await db.stores.find_one({"_id": po["store_id"]}, session=session)
        plan = await db.plans.find_one({"key": po["plan_key"]}, session=session)
        if not store or not plan:
            raise HTTPException(409, "Payment configuration is unavailable; settlement can be retried")
        sub = {**(store.get("subscription") or {}), "plan_key": plan["key"], "plan_name": plan["name"], "cycle": po["cycle"], "limits": plan.get("limits", {})}
        store["subscription"] = sub
        await extend(store, session=session)
        await make_invoice(store, po["amount"] / 100, "razorpay", payment_id, meta={"order_id": order_id}, session=session)
        return True

    # The paid marker, subscription extension and invoice commit together.
    # A database/provider retry cannot lose fulfillment or bill twice.
    async with await database_session(db.client) as session:
        return await session.with_transaction(apply)


class VerifyIn(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/stores/{store_id}/billing/razorpay/verify")
async def rzp_verify(store_id: str, body: VerifyIn, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "subscription", "manage")
    if not await db.payment_orders.find_one({"order_id": body.razorpay_order_id, "store_id": store["_id"]}, {"_id": 1}):
        raise HTTPException(404, "Payment order not found")
    _, s = rzp()
    exp = hmac.new(s.encode(), f"{body.razorpay_order_id}|{body.razorpay_payment_id}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(exp, body.razorpay_signature):
        raise HTTPException(400, "Payment signature is invalid")
    await settle(body.razorpay_order_id, body.razorpay_payment_id)
    return {"ok": True}


@router.post("/billing/razorpay/webhook")
async def rzp_webhook(request: Request):
    secret = os.environ.get("RAZORPAY_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(503, "Webhook secret not configured")
    raw = await request.body()
    sig = request.headers.get("X-Razorpay-Signature", "")
    if not hmac.compare_digest(hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(), sig):
        raise HTTPException(400, "Invalid signature")
    try:
        ev = json.loads(raw)
        if not isinstance(ev, dict):
            raise ValueError()
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, "Invalid webhook payload") from None
    if ev.get("event") in ("payment.captured", "order.paid"):
        payload = ev.get("payload")
        payment = payload.get("payment") if isinstance(payload, dict) else None
        p = payment.get("entity") if isinstance(payment, dict) else None
        if not isinstance(p, dict) or not p.get("order_id") or not p.get("id"):
            raise HTTPException(400, "Invalid webhook payload")
        await settle(p.get("order_id"), p.get("id"))
    return {"ok": True}


# ---------- review topics (Super Admin) ----------

class TopicIn(BaseModel):
    key: str = Field(pattern="^[a-z0-9_]{2,40}$")
    industry: Optional[str] = Field(default="", max_length=60)
    store_ids: List[str] = Field(default_factory=list, max_length=200)
    labels: dict
    prompts: dict = Field(default_factory=dict)
    ai_context: Optional[str] = Field(default="", max_length=300)
    ratings: List[int] = Field(default_factory=lambda: [1, 2, 3, 4, 5])
    active: bool = True


def topic_doc(b: TopicIn):
    d = b.model_dump()
    d["labels"] = {k: str(v)[:60] for k, v in d["labels"].items() if k in ("en", "hi", "gu") and v}
    d["prompts"] = {k: str(v)[:200] for k, v in d["prompts"].items() if k in ("en", "hi", "gu") and v}
    if "en" not in d["labels"]:
        raise HTTPException(422, "An English label is required")
    d["store_ids"] = [oid(s) for s in d["store_ids"]]
    d["ratings"] = sorted({r for r in d["ratings"] if 1 <= r <= 5})
    return d


@router.get("/super/topics")
async def topics(page: int | None = None, size: int = 20, store_id: Optional[str] = None, user: dict = Depends(sa)):
    scope = {}
    if store_id:
        store = await store_access(store_id, user)
        scope = {"$or": [
            {"store_ids": store["_id"]},
            {"store_ids": {"$size": 0}, "industry": {"$in": [None, "", store.get("industry")]}}
        ]}
    rows, total = await table_find(db.review_topics, scope, [("industry", 1), ("key", 1)], page, size, 500)
    return table_result(rows, total, page, size)


@router.post("/super/topics")
async def add_topic(body: TopicIn, request: Request, user: dict = Depends(sa)):
    d = {**topic_doc(body), "created_at": now()}
    d["_id"] = (await db.review_topics.insert_one(d)).inserted_id
    await audit(user, "topic.create", "topic", d["_id"], request=request)
    return ser(d)


@router.patch("/super/topics/{tid}")
async def edit_topic(tid: str, body: TopicIn, request: Request, user: dict = Depends(sa)):
    await db.review_topics.update_one({"_id": oid(tid)}, {"$set": topic_doc(body)})
    await audit(user, "topic.update", "topic", tid, request=request)
    return ser(await db.review_topics.find_one({"_id": oid(tid)}))


@router.delete("/super/topics/{tid}")
async def del_topic(tid: str, request: Request, user: dict = Depends(sa)):
    await db.review_topics.delete_one({"_id": oid(tid)})
    await audit(user, "topic.delete", "topic", tid, request=request)
    return {"ok": True}


# ---------- AI platform overview ----------

class AiGlobal(BaseModel):
    ai_enabled: bool


@router.get("/super/ai")
async def ai_overview(page: int = 1, size: int = 20, user: dict = Depends(sa)):
    skip, size = table_window(page, size)
    m0 = now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    result = await (await aggregate_cursor(db.ai_usage_events, [{"$match": {"created_at": {"$gte": m0}}},
                                               {"$group": {"_id": "$store_id", "n": {"$sum": 1}, "tokens": {"$sum": "$tokens"}, "cost": {"$sum": "$cost_usd"},
                                                           "copied": {"$sum": {"$cond": ["$copied", 1, 0]}}, "errors": {"$sum": {"$cond": ["$ok", 0, 1]}}}}, {"$sort": {"_id": 1}}, {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": skip}, {"$limit": size}]}}])).to_list(1)
    rows = result[0]["items"]
    total = result[0]["total"][0]["n"] if result[0]["total"] else 0
    names = {s["_id"]: s["name"] for s in await db.stores.find({"_id": {"$in": [r["_id"] for r in rows]}}, {"name": 1}).to_list(500)}
    gs = await db.settings.find_one({"_id": "global"}) or {}
    return {"total": total, "ai_enabled": gs.get("ai_enabled", True), "configured": ai_configured(), "model": os.environ.get("AI_MODEL"),
            "stores": [{"store": names.get(r["_id"], "?"), **{k: r[k] for k in ("n", "tokens", "cost", "copied", "errors")}} for r in rows]}


@router.put("/super/ai")
async def ai_toggle(body: AiGlobal, request: Request, user: dict = Depends(sa)):
    await db.settings.update_one({"_id": "global"}, {"$set": {"ai_enabled": body.ai_enabled}}, upsert=True)
    await audit(user, "ai.global", "settings", "global", meta=body.model_dump(), request=request)
    return {"ok": True}


# ---------- resellers (foundation) ----------

class ResellerIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: Optional[str] = Field(default="", max_length=120)
    commission_pct: float = Field(default=0, ge=0, le=100)
    store_ids: List[str] = Field(default_factory=list)
    active: bool = True


@router.get("/super/resellers")
async def resellers(page: int | None = None, size: int = 20, user: dict = Depends(sa)):
    rows, total = await table_find(db.resellers, {}, [("_id", -1)], page, size, 200)
    return table_result(rows, total, page, size)


@router.post("/super/resellers")
async def add_reseller(body: ResellerIn, request: Request, user: dict = Depends(sa)):
    d = {**body.model_dump(), "store_ids": [oid(s) for s in body.store_ids], "created_at": now()}
    d["_id"] = (await db.resellers.insert_one(d)).inserted_id
    await audit(user, "reseller.create", "reseller", d["_id"], request=request)
    return ser(d)


@router.delete("/super/resellers/{rid}")
async def del_reseller(rid: str, request: Request, user: dict = Depends(sa)):
    await db.resellers.update_one({"_id": oid(rid)}, {"$set": {"active": False}})
    await audit(user, "reseller.disable", "reseller", rid, request=request)
    return {"ok": True}


# ---------- account recovery (admin-assisted) ----------

@router.post("/super/users/{uid}/reset-link")
async def reset_link(uid: str, request: Request, user: dict = Depends(sa)):
    u = await db.users.find_one({"_id": oid(uid)})
    if not u:
        raise HTTPException(404, "User not found")
    token = secrets.token_urlsafe(32)
    await db.password_resets.insert_one({"token_hash": hashlib.sha256(token.encode()).hexdigest(), "user_id": u["_id"], "used": False,
                                         "expires_at": now() + timedelta(hours=24), "created_by": user["_id"], "created_at": now()})
    await audit(user, "user.reset_link", "user", uid, request=request)
    return {"path": f"/reset-password?token={token}", "expires_in_hours": 24}


# ---------- Google Business Profile ----------

GBP_SCOPE = "https://www.googleapis.com/auth/business.manage"


def gbp_cfg():
    cid, cs = os.environ.get("GOOGLE_CLIENT_ID"), os.environ.get("GOOGLE_CLIENT_SECRET")
    if not (cid and cs):
        raise HTTPException(503, "Google Business Profile needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET plus Google API approval")
    return cid, cs


@router.get("/stores/{store_id}/gbp")
async def gbp_status(store_id: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile")
    c = await db.gbp_connections.find_one({"store_id": store["_id"]}, {"access_token": 0, "refresh_token": 0})
    reviews = await db.gbp_reviews.find({"store_id": store["_id"]}).sort("update_time", -1).limit(100).to_list(100)
    return {"configured": bool(os.environ.get("GOOGLE_CLIENT_ID") and os.environ.get("GOOGLE_CLIENT_SECRET")), "connection": ser(c), "reviews": ser(reviews)}


@router.get("/stores/{store_id}/gbp/connect")
async def gbp_connect(store_id: str, request: Request, origin: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "configure")
    cid, _ = gbp_cfg()
    state = jwt.encode({"sid": str(store["_id"]), "uid": str(user["_id"]), "o": origin, "exp": now() + timedelta(minutes=10)}, os.environ["JWT_SECRET"], algorithm="HS256")
    from urllib.parse import urlencode
    # REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
    q = urlencode({"client_id": cid, "redirect_uri": f"{origin}/api/gbp/callback", "response_type": "code", "scope": GBP_SCOPE,
                   "access_type": "offline", "prompt": "consent", "state": state})
    return {"url": f"https://accounts.google.com/o/oauth2/v2/auth?{q}"}


@router.get("/gbp/callback")
async def gbp_callback(code: str, state: str):
    cid, cs = gbp_cfg()
    try:
        st = jwt.decode(state, os.environ["JWT_SECRET"], algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise HTTPException(400, "Invalid state")
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.post("https://oauth2.googleapis.com/token", data={"code": code, "client_id": cid, "client_secret": cs,
                                                                     "redirect_uri": f"{st['o']}/api/gbp/callback", "grant_type": "authorization_code"})
    if r.status_code >= 300:
        raise HTTPException(400, "Google did not accept the authorization")
    t = r.json()
    await db.gbp_connections.update_one({"store_id": oid(st["sid"])}, {"$set": {
        "access_token": t["access_token"], "refresh_token": t.get("refresh_token"), "expires_at": now() + timedelta(seconds=t.get("expires_in", 3600)),
        "connected_by": oid(st["uid"]), "status": "connected", "connected_at": now(),
        "deployment_scope": "staging" if staging_database() else "production"}}, upsert=True)
    return RedirectResponse(f"{st['o']}/admin/google-business?connected=1")


async def gbp_token(store_id):
    c = await db.gbp_connections.find_one({"store_id": store_id})
    if not c:
        raise HTTPException(400, "Connect Google Business Profile first")
    if staging_database() and c.get("deployment_scope") != "staging":
        raise HTTPException(409, "Reconnect a separate staging Google Business account before using this copied connection")
    if aware(c["expires_at"]) > now() + timedelta(minutes=2):
        return c, c["access_token"]
    cid, cs = gbp_cfg()
    async with httpx.AsyncClient(timeout=20) as h:
        r = await h.post("https://oauth2.googleapis.com/token", data={"client_id": cid, "client_secret": cs, "refresh_token": c.get("refresh_token"), "grant_type": "refresh_token"})
    if r.status_code >= 300:
        await db.gbp_connections.update_one({"_id": c["_id"]}, {"$set": {"status": "reauth_required"}})
        raise HTTPException(401, "Google access expired — reconnect the Business Profile")
    t = r.json()
    await db.gbp_connections.update_one({"_id": c["_id"]}, {"$set": {"access_token": t["access_token"], "expires_at": now() + timedelta(seconds=t.get("expires_in", 3600))}})
    return c, t["access_token"]


@router.get("/stores/{store_id}/gbp/locations")
async def gbp_locations(store_id: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "configure")
    _, tok = await gbp_token(store["_id"])
    h = {"Authorization": f"Bearer {tok}"}
    async with httpx.AsyncClient(timeout=20) as c:
        a = await c.get("https://mybusinessaccountmanagement.googleapis.com/v1/accounts", headers=h)
        if a.status_code >= 300:
            raise HTTPException(502, f"Google API error ({a.status_code}). Business Profile API access may still need approval.")
        out = []
        for acc in a.json().get("accounts", []):
            l = await c.get(f"https://mybusinessbusinessinformation.googleapis.com/v1/{acc['name']}/locations", params={"readMask": "name,title"}, headers=h)
            out += [{"account": acc["name"], "location": x["name"], "title": x.get("title")} for x in l.json().get("locations", [])]
    return out


class LocIn(BaseModel):
    account: str
    location: str
    title: Optional[str] = ""


@router.put("/stores/{store_id}/gbp/location")
async def gbp_set_location(store_id: str, body: LocIn, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "configure")
    await db.gbp_connections.update_one({"store_id": store["_id"]}, {"$set": body.model_dump()})
    return {"ok": True}


@router.post("/stores/{store_id}/gbp/sync")
async def gbp_sync(store_id: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "manage")
    c, tok = await gbp_token(store["_id"])
    if not c.get("location"):
        raise HTTPException(400, "Choose a location first")
    loc = c["location"].split("/")[-1]
    async with httpx.AsyncClient(timeout=30) as h:
        r = await h.get(f"https://mybusiness.googleapis.com/v4/{c['account']}/locations/{loc}/reviews", headers={"Authorization": f"Bearer {tok}"})
    if r.status_code >= 300:
        await db.gbp_connections.update_one({"_id": c["_id"]}, {"$set": {"last_sync_status": f"error {r.status_code}"}})
        raise HTTPException(502, f"Google API error ({r.status_code})")
    n = 0
    for rv in r.json().get("reviews", []):
        n += 1
        await db.gbp_reviews.update_one({"store_id": store["_id"], "review_id": rv["reviewId"]}, {"$set": {
            "name": rv.get("name"), "reviewer": (rv.get("reviewer") or {}).get("displayName"), "star_rating": rv.get("starRating"),
            "comment": rv.get("comment"), "create_time": rv.get("createTime"), "update_time": rv.get("updateTime"),
            "reply": (rv.get("reviewReply") or {}).get("comment"), "synced_at": now()}}, upsert=True)
    await db.gbp_connections.update_one({"_id": c["_id"]}, {"$set": {"last_sync_at": now(), "last_sync_status": "ok"}})
    return {"synced": n}


class ReplyIn(BaseModel):
    comment: str = Field(min_length=2, max_length=4000)


@router.put("/stores/{store_id}/gbp/reviews/{rid}/reply")
async def gbp_reply(store_id: str, rid: str, body: ReplyIn, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "manage")
    rv = await db.gbp_reviews.find_one({"store_id": store["_id"], "review_id": rid})
    if not rv:
        raise HTTPException(404, "Review not found")
    _, tok = await gbp_token(store["_id"])
    async with httpx.AsyncClient(timeout=20) as h:
        r = await h.put(f"https://mybusiness.googleapis.com/v4/{rv['name']}/reply", json={"comment": body.comment}, headers={"Authorization": f"Bearer {tok}"})
    if r.status_code >= 300:
        raise HTTPException(502, f"Google API error ({r.status_code})")
    await db.gbp_reviews.update_one({"_id": rv["_id"]}, {"$set": {"reply": body.comment}})
    await audit(user, "gbp.reply", "gbp_review", rid, store["_id"], request=request)
    return {"ok": True}


@router.post("/stores/{store_id}/gbp/reviews/{rid}/draft")
async def gbp_reply_draft(store_id: str, rid: str, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "manage")
    rv = await db.gbp_reviews.find_one({"store_id": store["_id"], "review_id": rid})
    if not rv or not ai_configured():
        raise HTTPException(404 if not rv else 503, "Review not found" if not rv else "AI is not configured")
    text = await generate_text(
        "Draft a short, polite, professional owner reply to a Google review. Do not promise compensation. Output only the reply.",
        f"Business: {store['name']}\nRating: {rv.get('star_rating')}\nReview: {rv.get('comment') or '(no text)'}")
    await db.ai_usage_events.insert_one({"store_id": store["_id"], "session_id": "gbp", "kind": "gbp_reply", "tokens": len(text or "") // 3,
                                         "cost_usd": 0, "model": os.environ["AI_MODEL"], "ok": True, "copied": False, "created_at": now()})
    return {"text": (text or "").strip()}


@router.delete("/stores/{store_id}/gbp")
async def gbp_disconnect(store_id: str, request: Request, user: dict = Depends(staff)):
    store = await authorize(store_id, user, "business_profile", "configure")
    await db.gbp_connections.delete_one({"store_id": store["_id"]})
    await audit(user, "gbp.disconnect", "store", store["_id"], store["_id"], request=request)
    return {"ok": True}


# ---------- scheduled jobs ----------

async def daily_jobs(run_id):
    from routes_v3_store import run_campaign
    for c in await db.campaigns.find({"status": "scheduled", "schedule_at": {"$lte": now()}}).to_list(200):
        store = await db.stores.find_one({"_id": c["store_id"]})
        if store and (store.get("features") or {}).get("campaigns"):
            await run_campaign(store, c)
    soon = now() + timedelta(days=7)
    for s in await db.stores.find({"subscription.status": {"$in": ["active", "trial"]}, "subscription.ends_at": {"$lte": soon}}).to_list(1000):
        state = sub_state(s)
        await db.store_alerts.update_one({"store_id": s["_id"], "key": f"renewal:{aware(s['subscription']['ends_at']).date()}"},
                                         {"$setOnInsert": {"title": "Subscription renewal due" if state in ("active", "trial") else f"Subscription {state}",
                                                           "created_at": now(), "read": False}}, upsert=True)
    for r in await db.offer_redemptions.find({"status": "issued", "expires_at": {"$lte": now() + timedelta(days=1), "$gt": now()}, "reminded": {"$ne": True}}).to_list(2000):
        await db.notifications.insert_one({"customer_id": r["customer_id"], "store_id": r["store_id"], "title": "Your offer expires soon",
                                           "body": f"{r.get('title')} — code {r['code']}", "read": False, "created_at": now()})
        await db.offer_redemptions.update_one({"_id": r["_id"]}, {"$set": {"reminded": True}})
    await db.cron_runs.update_one({"_id": run_id}, {"$set": {"finished_at": now()}})


@router.post("/cron/daily")
async def cron_daily(request: Request, bg: BackgroundTasks):
    # Cron endpoints must ack 2xx immediately; enqueue/background the actual work.
    auth = request.headers.get("Authorization", "")
    secret = os.environ.get("WEBHOOK_CRON_SECRET", "")
    if not secret or not auth.startswith("Bearer ") or not hmac.compare_digest(auth[7:], secret):
        raise HTTPException(401, "Unauthorized")
    run_id = request.headers.get("X-Webhook-Id") or rand_code(12)
    r = await db.cron_runs.update_one({"_id": run_id}, {"$setOnInsert": {"started_at": now()}}, upsert=True)
    if r.upserted_id:
        bg.add_task(daily_jobs, run_id)
    return {"accepted": True}


@router.get("/stores/{store_id}/alerts")
async def alerts(store_id: str, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    return ser(await db.store_alerts.find({"store_id": store["_id"]}).sort("created_at", -1).limit(20).to_list(20))
