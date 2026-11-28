"""Table orders and item-specific room requests, scoped to store entitlements."""
from qr_routing import effective_qr_kind
from item_services import item_service_kind
from service_reporting import report_dates, report_pipeline
import asyncio
import json
import secrets
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, EmailStr
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from core import (db, oid, now, ser, authorize, effective_perms, current_user,
                  rate_limit, client_ip, audit, hash_password)
from routes_public import live_store

router = APIRouter(prefix="/api")
TRANSITIONS = {
    "order": {"requested": ["accepted", "cancelled"], "accepted": ["preparing", "cancelled"],
              "preparing": ["ready", "cancelled"], "ready": ["delivered", "cancelled"], "delivered": [], "cancelled": []},
    "room": {"requested": ["confirmed", "declined", "cancelled"], "confirmed": ["checked_in", "cancelled"],
             "checked_in": ["completed"], "completed": [], "declined": [], "cancelled": []},
}


def public_enabled(store, kind):
    f = store.get("features") or {}
    module = "orders" if kind == "order" else "room_bookings"
    feature = "ordering" if kind == "order" else "room_bookings"
    if not f.get("menu_catalog") or not f.get(feature):
        raise HTTPException(403, "This service is not enabled for this business")
    if (store.get("action_permissions") or {}).get(module, {}).get("create") is False:
        raise HTTPException(403, "New requests are currently disabled")


def amount(value):
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class LineIn(BaseModel):
    item_id: str
    quantity: int = Field(ge=1, le=50)
    variant: str = Field(default="", max_length=80)


class ServiceIn(BaseModel):
    kind: str = Field(pattern="^(order|room)$")
    request_key: str = Field(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9-]+$")
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=30)
    notes: str = Field(default="", max_length=500)
    qr_code: str = Field(default="", max_length=20)
    items: list[LineIn] = Field(min_length=1, max_length=50)
    check_in: date | None = None
    check_out: date | None = None
    guests: int = Field(default=1, ge=1, le=30)


async def price_lines(store, body):
    nights = 1
    if body.kind == "room":
        today = now().astimezone(ZoneInfo(store.get("timezone") or "Asia/Kolkata")).date()
        if not body.check_in or not body.check_out or body.check_in < today or body.check_out <= body.check_in:
            raise HTTPException(422, "Choose arrival today or later and departure after arrival")
        nights = (body.check_out - body.check_in).days
        if nights > 90 or len(body.items) != 1 or body.items[0].quantity != 1:
            raise HTTPException(422, "Request one room for up to 90 nights")
    lines, total = [], Decimal("0")
    for line in body.items:
        item = await db.menu_items.find_one({"_id": oid(line.item_id), "store_id": store["_id"], "active": True, "available": True})
        if not item:
            raise HTTPException(422, "An item is no longer available. Please review your selection.")
        if item.get("catalog_id") and not await db.catalogs.find_one({"_id": item["catalog_id"], "store_id": store["_id"], "active": True}):
            raise HTTPException(422, "This catalog is no longer available")
        service = item_service_kind(item)
        if service != ("menu" if body.kind == "order" else "room"):
            raise HTTPException(422, "This item does not support the selected service")
        if body.kind == "room" and body.guests > item.get("max_guests", 2):
            raise HTTPException(422, "Guest count exceeds this room's capacity")
        price = item.get("discount_price") if item.get("discount_price") is not None else item.get("price")
        variants = item.get("variants") or []
        if variants:
            variant = next((v for v in variants if v["name"] == line.variant), None)
            if not variant:
                raise HTTPException(422, "Choose an available item option")
            price = variant.get("price")
        elif line.variant:
            raise HTTPException(422, "This option is no longer available")
        if price is None or not amount(price).is_finite() or amount(price) < 0:
            raise HTTPException(422, "An item price is unavailable; please contact the business")
        unit = amount(price)
        subtotal = unit * line.quantity * nights
        lines.append({"item_id": str(item["_id"]), "name": item["name"], "variant": line.variant,
                      "quantity": line.quantity, "unit_price": float(unit), "subtotal": float(subtotal)})
        total += subtotal
    return lines, float(total), nights


@router.get("/public/stores/{slug}/table-context")
async def table_context(slug: str, code: str):
    store = await live_store(slug)
    q = await db.qr_links.find_one({"store_id": store["_id"], "code": code.upper(), "active": True})
    if not q or effective_qr_kind(q) != "table" or not (store.get("features") or {}).get("qr_codes"):
        raise HTTPException(404, "This table QR is unavailable. Ask staff for a current code.")
    return {"label": q["label"], "code": q["code"]}


@router.post("/public/stores/{slug}/service-requests")
async def create_request(slug: str, body: ServiceIn, request: Request):
    store = await live_store(slug)
    public_enabled(store, body.kind)
    existing = await db.service_requests.find_one({"store_id": store["_id"], "request_key": body.request_key})
    if existing:
        return ser(existing)
    await rate_limit(f"service:{client_ip(request)}", 20, 3600)
    table = None
    if body.kind == "order":
        context = await table_context(slug, body.qr_code)
        table = context["label"]
    lines, total, nights = await price_lines(store, body)
    sequence = await db.service_counters.find_one_and_update({"_id": store["_id"]}, {"$inc": {"value": 1}}, upsert=True, return_document=ReturnDocument.AFTER)
    stamp = now()
    doc = {"store_id": store["_id"], "request_key": body.request_key, "kind": body.kind,
           "number": f"{'ORD' if body.kind == 'order' else 'ROOM'}-{sequence['value']:05d}",
           "receipt_token": secrets.token_urlsafe(32), "name": body.name.strip(), "phone": body.phone.strip(),
           "notes": body.notes, "items": lines, "total": total, "original_total": total, "paid_amount": 0, "currency": store.get("currency") or "INR",
           "table": table, "qr_code": body.qr_code.upper() if table else "", "status": "requested", "version": 1,
           "check_in": body.check_in.isoformat() if body.check_in else None,
           "check_out": body.check_out.isoformat() if body.check_out else None, "guests": body.guests, "nights": nights,
           "created_at": stamp, "updated_at": stamp, "history": [{"status": "requested", "at": stamp}]}
    try:
        doc["_id"] = (await db.service_requests.insert_one(doc)).inserted_id
    except DuplicateKeyError:
        doc = await db.service_requests.find_one({"store_id": store["_id"], "request_key": body.request_key})
        if not doc:
            raise HTTPException(409, "Please retry this request")
    return ser(doc)


@router.get("/public/stores/{slug}/service-receipts/{token}")
async def receipt(slug: str, token: str):
    store = await live_store(slug)
    doc = await db.service_requests.find_one({"store_id": store["_id"], "receipt_token": token})
    if not doc:
        raise HTTPException(404, "Request not found")
    return ser(doc)


async def service_snapshot(store_id, user, kind):
    module = "orders" if kind == "order" else "room_bookings"
    store = await authorize(store_id, user, module)
    scope = {"store_id": store["_id"], "kind": kind}
    stats = await db.service_requests.aggregate([{"$match": scope}, {"$group": {
        "_id": "$status", "count": {"$sum": 1}, "value": {"$sum": "$total"}}}]).to_list(20)
    rows = await db.service_requests.find(scope, {"receipt_token": 0, "request_key": 0}).sort("created_at", -1).limit(300).to_list(300)
    return {"items": ser(rows), "stats": stats, "transitions": TRANSITIONS[kind]}


@router.get("/stores/{store_id}/service-requests")
async def list_requests(store_id: str, kind: str = "order", user: dict = Depends(current_user)):
    if kind not in TRANSITIONS:
        raise HTTPException(422, "Invalid service type")
    return await service_snapshot(store_id, user, kind)


@router.get("/stores/{store_id}/service-report")
async def service_report(store_id: str, kind: str = "order", period: str = "all",
                         start: date | None = None, end: date | None = None,
                         page: int = Query(default=1, ge=1), search: str = Query(default="", max_length=120),
                         status: str = "all", user: dict = Depends(current_user)):
    if kind not in TRANSITIONS or (status != "all" and status not in TRANSITIONS[kind]):
        raise HTTPException(422, "Invalid service type or status")
    store = await authorize(store_id, user, "orders" if kind == "order" else "room_bookings")
    dates, start_label, end_label = report_dates(store, period, start, end)
    scope = {"store_id": store["_id"], "kind": kind, **dates}
    result = (await db.service_requests.aggregate(report_pipeline(
        scope, store.get("timezone") or "Asia/Kolkata", page, search, status)).to_list(1))[0]
    return {"items": ser(result["items"]), "stats": result["stats"], "daily": result["daily"],
            "matched": result["matched"][0]["count"] if result["matched"] else 0,
            "page": page, "start": start_label, "end": end_label,
            "timezone": store.get("timezone") or "Asia/Kolkata", "transitions": TRANSITIONS[kind]}


class BillingIn(BaseModel):
    version: int = Field(ge=1)
    total: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    paid_amount: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    note: str = Field(min_length=3, max_length=500)


@router.patch("/stores/{store_id}/service-requests/{rid}/billing")
async def update_billing(store_id: str, rid: str, body: BillingIn, request: Request, user: dict = Depends(current_user)):
    scope = {"_id": oid(rid), "store_id": oid(store_id)}
    doc = await db.service_requests.find_one(scope)
    if not doc:
        raise HTTPException(404, "Request not found")
    await authorize(store_id, user, "orders" if doc["kind"] == "order" else "room_bookings", "manage")
    if len(body.note.strip()) < 3:
        raise HTTPException(422, "Enter a reason for this billing change")
    if body.total is None and body.paid_amount is None:
        raise HTTPException(422, "Enter a charge or payment amount")
    if body.total is not None and (doc["kind"] != "room" or doc["status"] not in ("confirmed", "checked_in", "completed")):
        raise HTTPException(409, "Only confirmed room bookings allow charge adjustments")
    if body.paid_amount is not None and doc["status"] == "requested":
        raise HTTPException(409, "Confirm or accept the request before recording payment")
    stamp = now()
    values = {"updated_at": stamp, "original_total": doc.get("original_total", doc["total"])}
    changes = {}
    for field in ("total", "paid_amount"):
        value = getattr(body, field)
        if value is not None:
            values[field] = float(value)
            changes[field] = {"before": doc.get(field, 0), "after": float(value)}
    event = {"status": doc["status"], "event": "billing", "at": stamp,
             "actor": user.get("name") or user["email"], "note": body.note.strip(), "changes": changes}
    updated = await db.service_requests.find_one_and_update({**scope, "version": body.version}, {
        "$set": values, "$inc": {"version": 1}, "$push": {"history": event}}, return_document=ReturnDocument.AFTER)
    if not updated:
        raise HTTPException(409, "Another team member updated this request. Review the latest amounts before saving.")
    await audit(user, "service.billing", "service_request", rid, store_id, changes, request)
    return {"ok": True}


class StatusIn(BaseModel):
    status: str = Field(max_length=30)
    version: int = Field(ge=1)
    note: str = Field(default="", max_length=500)


@router.patch("/stores/{store_id}/service-requests/{rid}")
async def update_request(store_id: str, rid: str, body: StatusIn, request: Request, user: dict = Depends(current_user)):
    scope = {"_id": oid(rid), "store_id": oid(store_id)}
    doc = await db.service_requests.find_one(scope)
    if not doc:
        raise HTTPException(404, "Request not found")
    module = "orders" if doc["kind"] == "order" else "room_bookings"
    await authorize(store_id, user, module, "manage")
    if body.status not in TRANSITIONS[doc["kind"]].get(doc["status"], []):
        raise HTTPException(409, "This status transition is not allowed")
    stamp = now()
    updated = await db.service_requests.find_one_and_update({**scope, "version": body.version}, {
        "$set": {"status": body.status, "updated_at": stamp, "staff_note": body.note}, "$inc": {"version": 1},
        "$push": {"history": {"status": body.status, "at": stamp, "actor": user.get("name") or user["email"], "note": body.note}}}, return_document=ReturnDocument.AFTER)
    if not updated:
        raise HTTPException(409, "Another team member updated this request. Please review the latest status.")
    await audit(user, "service.status", "service_request", rid, store_id, {"status": body.status}, request)
    return {"ok": True}


@router.get("/stores/{store_id}/service-stream")
async def service_stream(store_id: str, request: Request, user: dict = Depends(current_user)):
    # Mongo-backed snapshots work across API processes and need no replica set.
    from core import store_access
    store = await store_access(store_id, user)
    perms = await effective_perms(store, user)
    if not any(perms["perms"][m]["view"] for m in ("orders", "room_bookings")):
        raise HTTPException(403, "No service access")

    async def events():
        previous = None
        while not await request.is_disconnected():
            try:
                fresh = await current_user(request)
                store = await store_access(store_id, fresh)
                perms = await effective_perms(store, fresh)
                payload = {}
                for module, kind in (("orders", "order"), ("room_bookings", "room")):
                    if perms["perms"][module]["view"]:
                        payload[kind] = await service_snapshot(store_id, fresh, kind)
                if not payload:
                    yield 'event: revoked\ndata: {}\n\n'
                    return
                serialized = json.dumps(payload, default=str)
                if serialized != previous:
                    yield f"data: {serialized}\n\n"
                    previous = serialized
                else:
                    yield ": heartbeat\n\n"
                await asyncio.sleep(2)
            except HTTPException as exc:
                event = "session_expired" if exc.status_code == 401 else "revoked"
                yield f'event: {event}\ndata: {{}}\n\n'
                return
    # Explicit identity encoding prevents the app's gzip middleware buffering SSE.
    return StreamingResponse(events(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Content-Encoding": "identity"})


class StaffIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(default="", max_length=200)
    orders: bool = False
    room_bookings: bool = False


@router.post("/stores/{store_id}/service-team")
async def add_staff(store_id: str, body: StaffIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "team", "manage")
    role = (await effective_perms(store, user))["role"]
    if role not in ("owner", "super_admin"):
        raise HTTPException(403, "Only the owner or Super Admin can add service staff")
    email = body.email.lower()
    member = await db.users.find_one({"email": email})
    if member:
        membership = await db.store_memberships.find_one({"user_id": member["_id"], "store_id": store["_id"]})
        if not membership or membership.get("role") != "staff":
            raise HTTPException(409, "This email belongs to another account. Use a new staff email.")
    else:
        if len(body.password) < 8:
            raise HTTPException(422, "A new staff account needs a password of at least 8 characters")
        member = {"email": email, "name": body.name.strip(), "password_hash": hash_password(body.password),
                  "role": "store_admin", "active": True, "token_version": 0, "created_at": now()}
        try:
            member["_id"] = (await db.users.insert_one(member)).inserted_id
        except DuplicateKeyError:
            raise HTTPException(409, "Email already exists. Please retry.")
    grants = {"orders": body.orders, "room_bookings": body.room_bookings}
    await db.store_memberships.update_one({"user_id": member["_id"], "store_id": store["_id"]},
        {"$set": {"role": "staff", "service_permissions": grants}}, upsert=True)
    await audit(user, "team.service_access", "user", member["_id"], store_id, grants, request)
    return {"ok": True}
