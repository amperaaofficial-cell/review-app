from mongo_driver import aggregate_cursor
from ordering_policy import service_flags
"""Table orders and item-specific room requests, scoped to store entitlements."""
from qr_routing import effective_qr_kind
from item_services import item_service_kind
from service_reporting import report_dates, report_pipeline
import asyncio
import json
import secrets
import hashlib
from typing import Annotated
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, EmailStr, StrictBool, field_validator
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from bson import ObjectId

from core import (db, oid, now, ser, authorize, effective_perms, current_user,
                  rate_limit, client_ip, audit, hash_password, optional_user, normalize_phone)
from routes_public import live_store

router = APIRouter(prefix="/api")
TRANSITIONS = {
    "order": {"requested": ["accepted", "cancelled"], "accepted": ["preparing", "cancelled"],
              "preparing": ["ready", "cancelled"], "ready": ["delivered", "cancelled"], "delivered": [], "cancelled": []},
    "room": {"requested": ["confirmed", "declined", "cancelled"], "confirmed": ["checked_in", "cancelled"],
             "checked_in": ["completed"], "completed": [], "declined": [], "cancelled": []},
}


def public_enabled(store, kind):
    if store.get("ordering_enabled", True) is False:
        raise HTTPException(403, "Ordering and booking requests are currently paused. Please contact the business.")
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
    email: EmailStr | None = None
    visit_token: str = Field(default="", max_length=128, pattern=r"^[a-zA-Z0-9-]*$")
    notes: str = Field(default="", max_length=500)
    qr_code: str = Field(default="", max_length=20)
    items: list[LineIn] = Field(min_length=1, max_length=50)
    check_in: date | None = None
    check_out: date | None = None
    guests: int = Field(default=1, ge=1, le=30)

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value):
        normalize_phone(value)
        return value.strip()

    @field_validator("name")
    @classmethod
    def valid_name(cls, value):
        if not value.strip():
            raise ValueError("Enter your name")
        return value.strip()


async def price_lines(store, body):
    nights = 1
    if body.kind == "room":
        today = now().astimezone(ZoneInfo(store.get("timezone") or "Asia/Kolkata")).date()
        if not body.check_in or not body.check_out or body.check_in < today or body.check_out <= body.check_in:
            raise HTTPException(422, "Choose arrival today or later and departure after arrival")
        nights = (body.check_out - body.check_in).days
        if nights > 90 or len(body.items) != 1 or body.items[0].quantity != 1:
            raise HTTPException(422, "Request one room for up to 90 nights")
    quantities = {}
    for line in body.items:
        key = (line.item_id, line.variant)
        quantities[key] = quantities.get(key, 0) + line.quantity
        if quantities[key] > 50:
            raise HTTPException(422, "Maximum quantity is 50 per item option")
    ids = list({oid(line.item_id) for line in body.items})
    records = await db.menu_items.find({"_id": {"$in": ids}, "store_id": store["_id"], "active": True, "available": True},
        {key: 1 for key in ("name", "price", "discount_price", "variants", "service_kind", "duration", "max_guests", "catalog_id", "images", "image_url")}).to_list(len(ids))
    items_by_id = {str(item["_id"]): item for item in records}
    catalog_ids = list({item["catalog_id"] for item in records if item.get("catalog_id")})
    catalogs = await db.catalogs.find({"_id": {"$in": catalog_ids}, "store_id": store["_id"], "active": True}, {"_id": 1}).to_list(len(catalog_ids)) if catalog_ids else []
    active_catalogs = {catalog["_id"] for catalog in catalogs}
    lines, total = [], Decimal("0")
    for line in body.items:
        item = items_by_id.get(line.item_id)
        if not item:
            raise HTTPException(422, "An item is no longer available. Please review your selection.")
        if item.get("catalog_id") and item["catalog_id"] not in active_catalogs:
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
        lines.append({"item_id": str(item["_id"]), "name": item["name"], "image_url": (item.get("images") or [{}])[0].get("url") or item.get("image_url"), "variant": line.variant,
                      "quantity": line.quantity, "unit_price": float(unit), "subtotal": float(subtotal)})
        total += subtotal
    return lines, float(total), nights


@router.get("/public/stores/{slug}/table-context")
async def table_context(slug: str, code: str):
    store = await live_store(slug)
    q = await db.qr_links.find_one({"store_id": store["_id"], "code": code.upper(), "active": True})
    if not q or effective_qr_kind(q) != "table" or not (store.get("features") or {}).get("qr_codes"):
        raise HTTPException(404, "This table QR is unavailable. Ask staff for a current code.")
    if q.get("ordering_enabled", True) is False:
        raise HTTPException(403, "Ordering is currently paused for this table. Please ask staff for assistance.")
    return {"label": q["label"], "code": q["code"]}


@router.get("/public/stores/{slug}/service-availability")
async def service_availability(slug: str, response: Response, code: str = ""):
    store = await live_store(slug)
    flags = service_flags(store)
    if code:
        qr = await db.qr_links.find_one({"store_id": store["_id"], "code": code.upper()})
        if not qr or not qr.get("active", True) or (effective_qr_kind(qr) == "table" and
                (not (store.get("features") or {}).get("qr_codes") or qr.get("ordering_enabled", True) is False)):
            flags = {"order": False, "room": False}
    response.headers["Cache-Control"] = "no-store"
    return flags


class OrderingSwitchIn(BaseModel):
    enabled: StrictBool


@router.get("/stores/{store_id}/ordering-controls")
async def ordering_controls(store_id: str, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "ordering_controls", "view")
    links = await db.qr_links.find({"store_id": store["_id"]}).sort("label", 1).to_list(300)
    return {"ordering_enabled": store.get("ordering_enabled", True), "availability": service_flags(store),
            "tables": [{"id": str(q["_id"]), "label": q["label"], "code": q["code"],
                        "active": q.get("active", True), "ordering_enabled": q.get("ordering_enabled", True)}
                       for q in links if effective_qr_kind(q) == "table"]}


@router.patch("/stores/{store_id}/ordering-controls")
async def set_ordering(store_id: str, body: OrderingSwitchIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "ordering_controls", "manage")
    await db.stores.update_one({"_id": store["_id"]}, {"$set": {"ordering_enabled": body.enabled, "updated_at": now()}})
    await audit(user, "ordering.availability", "store", store["_id"], store["_id"], {"enabled": body.enabled}, request)
    return {"ordering_enabled": body.enabled}


@router.patch("/stores/{store_id}/ordering-controls/tables/{qid}")
async def set_table_ordering(store_id: str, qid: str, body: OrderingSwitchIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "ordering_controls", "manage")
    query = {"_id": oid(qid), "store_id": store["_id"]}
    qr = await db.qr_links.find_one(query)
    if not qr or effective_qr_kind(qr) != "table":
        raise HTTPException(404, "Table QR not found")
    result = await db.qr_links.update_one(query, {"$set": {"ordering_enabled": body.enabled}})
    if not result.matched_count:
        raise HTTPException(404, "Table QR not found")
    await audit(user, "ordering.table_availability", "qr_link", qid, store["_id"], {"enabled": body.enabled}, request)
    return {"ordering_enabled": body.enabled}


@router.post("/public/stores/{slug}/service-requests")
async def create_request(slug: str, body: ServiceIn, request: Request):
    store = await live_store(slug)
    public_enabled(store, body.kind)
    user = await optional_user(request)
    if not user:
        raise HTTPException(401, "Sign in to place an order or booking request")
    if user.get("role") != "customer":
        raise HTTPException(403, "Use a customer account to place an order or booking request")
    visit_hash = hashlib.sha256(body.visit_token.encode()).hexdigest() if len(body.visit_token) >= 32 else None
    existing = await db.service_requests.find_one({"store_id": store["_id"], "request_key": body.request_key})
    if existing:
        if existing.get("customer_id") and existing["customer_id"] != user["_id"]:
            raise HTTPException(409, "This request key is already in use")
        # A retry key identifies a submission; it is not an ownership credential.
        if existing.get("visit_hash") and existing["visit_hash"] != visit_hash and (not user or existing.get("customer_id") != user["_id"]):
            raise HTTPException(409, "This request key is already in use")
        return customer_receipt(existing)
    await rate_limit(f"service:{client_ip(request)}", 20, 3600)
    table = None
    if body.kind == "order" or body.qr_code:
        context = await table_context(slug, body.qr_code)
        if body.kind == "order":
            table = context["label"]
    if not body.name.strip() or not body.phone.strip():
        raise HTTPException(422, "Enter your name and phone number")
    lines, total, nights = await price_lines(store, body)
    contact = None
    if user or visit_hash:
        from store_customers import service_contact
        contact = await service_contact(store, body, user, visit_hash)
    sequence = await db.service_counters.find_one_and_update({"_id": store["_id"]}, {"$inc": {"value": 1}}, upsert=True, return_document=ReturnDocument.AFTER)
    stamp = now()
    doc = {"customer_id": user["_id"] if user else None, "store_customer_id": contact["_id"] if contact else None,
           "visit_hash": visit_hash, "email": user.get("email", "") if user else str(body.email or ""),
           "store_id": store["_id"], "request_key": body.request_key, "kind": body.kind,
           "number": f"{'ORD' if body.kind == 'order' else 'ROOM'}-{sequence['value']:05d}",
           "receipt_token": secrets.token_urlsafe(32), "name": body.name.strip(), "phone": body.phone.strip(),
           "notes": body.notes, "items": lines, "total": total, "original_total": total, "paid_amount": 0, "currency": store.get("currency") or "INR",
           "table": table, "qr_code": body.qr_code.upper() if table else "", "status": "requested", "version": 1,
           "check_in": body.check_in.isoformat() if body.check_in else None,
           "check_out": body.check_out.isoformat() if body.check_out else None, "guests": body.guests, "nights": nights,
           "created_at": stamp, "updated_at": stamp, "history": [{"status": "requested", "at": stamp}]}
    # Recheck after pricing/contact work so a pause during an in-flight checkout is respected.
    public_enabled(await live_store(slug), body.kind)
    if body.kind == "order" or body.qr_code:
        await table_context(slug, body.qr_code)
    try:
        doc["_id"] = (await db.service_requests.insert_one(doc)).inserted_id
    except DuplicateKeyError:
        doc = await db.service_requests.find_one({"store_id": store["_id"], "request_key": body.request_key})
        if not doc:
            raise HTTPException(409, "Please retry this request")
        if doc.get("customer_id") and doc["customer_id"] != user["_id"]:
            raise HTTPException(409, "This request key is already in use")
        if doc.get("visit_hash") and doc["visit_hash"] != visit_hash and (not user or doc.get("customer_id") != user["_id"]):
            raise HTTPException(409, "This request key is already in use")
    return customer_receipt(doc)


def customer_receipt(doc):
    # Public receipt credentials never reveal private visit/profile identifiers.
    return ser({k: v for k, v in doc.items() if k not in ("visit_hash", "request_key", "store_customer_id", "customer_id")})


@router.get("/public/stores/{slug}/service-receipts/{token}")
async def receipt(slug: str, token: str):
    store = await live_store(slug)
    doc = await db.service_requests.find_one({"store_id": store["_id"], "receipt_token": token})
    if not doc:
        raise HTTPException(404, "Request not found")
    return customer_receipt(doc)


class CustomerCancelIn(BaseModel):
    version: int = Field(ge=1)
    reason: str = Field(default="", max_length=500)


@router.post("/public/stores/{slug}/service-receipts/{token}/cancel")
async def cancel_customer_request(slug: str, token: str, body: CustomerCancelIn, request: Request):
    store = await live_store(slug)
    await rate_limit(f"service-cancel:{client_ip(request)}", 60, 3600)
    scope = {"store_id": store["_id"], "receipt_token": token}
    doc = await db.service_requests.find_one(scope)
    if not doc:
        raise HTTPException(404, "Request not found")
    if "cancelled" not in TRANSITIONS[doc["kind"]].get(doc["status"], []):
        raise HTTPException(409, "This request can no longer be cancelled")
    stamp = now()
    updated = await db.service_requests.find_one_and_update(
        {**scope, "version": body.version, "status": doc["status"]},
        {"$set": {"status": "cancelled", "updated_at": stamp, "cancelled_by": "customer"}, "$inc": {"version": 1},
         "$push": {"history": {"status": "cancelled", "event": "customer_cancellation", "actor": "Customer", "actor_type": "customer", "at": stamp, "note": body.reason.strip()}}},
        return_document=ReturnDocument.AFTER)
    if not updated:
        raise HTTPException(409, "Request changed. Review its latest status before cancelling.")
    await audit(None, "service.customer_cancel", "service_request", doc["_id"], store["_id"], {"actor_type": "customer", "status": "cancelled"}, request)
    return customer_receipt(updated)


class TrackingIn(BaseModel):
    visit_token: str = Field(default="", max_length=128)
    receipt_tokens: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(default_factory=list, max_length=100)
    history: bool = False
    page: int = Field(default=1, ge=1)


async def tracking_scope(store, body, request):
    user = await optional_user(request)
    owners = []
    if user and user.get("role") == "customer":
        owners.append({"customer_id": user["_id"]})
    if len(body.visit_token) >= 32:
        owners.append({"visit_hash": hashlib.sha256(body.visit_token.encode()).hexdigest()})
    if body.receipt_tokens:
        owners.append({"receipt_token": {"$in": body.receipt_tokens}})
    if not owners:
        raise HTTPException(403, "A customer session or receipt is required")
    return {"store_id": store["_id"], "$or": owners}


async def tracking_snapshot(scope, body):
    latest = await db.service_requests.find_one(scope, {"updated_at": 1, "version": 1}, sort=[("updated_at", -1)])
    revision = f"{latest.get('updated_at')}:{latest.get('version')}" if latest else ""
    scope = {**scope, "status": {"$in" if body.history else "$nin": ["delivered", "completed", "cancelled", "declined"]}}
    rows = await db.service_requests.find(scope, {"visit_hash": 0, "request_key": 0, "customer_id": 0, "store_customer_id": 0}).sort([("created_at", -1), ("_id", -1)]).skip((body.page - 1) * 20).limit(20).to_list(20)
    return {"items": ser(rows), "total": await db.service_requests.count_documents(scope), "page": body.page, "revision": revision}


@router.post("/public/stores/{slug}/service-tracking")
async def track_requests(slug: str, body: TrackingIn, request: Request):
    await rate_limit(f"service-track:{client_ip(request)}", 180, 60)
    store = await live_store(slug)
    return await tracking_snapshot(await tracking_scope(store, body, request), body)


@router.post("/public/stores/{slug}/service-tracking/stream")
async def tracking_stream(slug: str, body: TrackingIn, request: Request):
    await rate_limit(f"service-track-stream:{client_ip(request)}", 30, 60)
    store = await live_store(slug)
    await tracking_scope(store, body, request)
    async def events():
        previous = None
        while not await request.is_disconnected():
            try:
                fresh = await live_store(slug)
                data = await tracking_snapshot(await tracking_scope(fresh, body, request), body)
                encoded = json.dumps(data, default=str)
                yield f"data: {encoded}\n\n" if encoded != previous else ": heartbeat\n\n"
                previous = encoded
                await asyncio.sleep(3)
            except HTTPException as exc:
                event = "session_expired" if exc.status_code == 401 else "revoked"
                yield f"event: {event}\ndata: {{}}\n\n"
                return
    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Content-Encoding": "identity"})


async def attach_service_images(rows, store_id):
    """Use current catalog covers, including for requests placed before images were saved."""
    ids = {ObjectId(line["item_id"]) for row in rows for line in row.get("items", []) if ObjectId.is_valid(line.get("item_id", ""))}
    if not ids:
        return
    covers = await db.menu_items.find({"store_id": store_id, "_id": {"$in": list(ids)}}, {"image_url": 1, "images": {"$slice": 1}}).to_list(len(ids))
    images = {str(item["_id"]): (item.get("images") or [{}])[0].get("url") or item.get("image_url") for item in covers}
    for row in rows:
        for line in row.get("items", []):
            if line.get("item_id") in images:
                line["image_url"] = images[line["item_id"]]


async def service_snapshot(store_id, user, kind, live=False):
    module = "orders" if kind == "order" else "room_bookings"
    store = await authorize(store_id, user, module)
    scope = {"store_id": store["_id"], "kind": kind}
    stats = await (await aggregate_cursor(db.service_requests, [{"$match": scope}, {"$group": {
        "_id": "$status", "count": {"$sum": 1}, "value": {"$sum": "$total"}}}])).to_list(20)
    projection = {"number": 1, "kind": 1, "status": 1, "version": 1, "table": 1, "name": 1, "items.item_id": 1, "items.image_url": 1, "items.name": 1, "items.quantity": 1, "check_in": 1, "check_out": 1, "guests": 1, "currency": 1, "total": 1, "updated_at": 1, "cancelled_by": 1, "history": {"$elemMatch": {"status": "cancelled"}}} if live else {"receipt_token": 0, "request_key": 0, "visit_hash": 0}
    rows = await db.service_requests.find(scope, projection).sort("updated_at" if live else "created_at", -1).limit(300).to_list(300)
    await attach_service_images(rows, store["_id"])
    for row in rows:
        if row.get("status") == "cancelled" and not row.get("cancelled_by"):
            cancellation = next((event for event in row.get("history", []) if event.get("status") == "cancelled"), {})
            row["cancelled_by"] = "customer" if cancellation.get("actor_type") == "customer" or cancellation.get("event") == "customer_cancellation" else "operator"
        if live:
            row.pop("history", None)
    return {"items": ser(rows), "stats": stats, "transitions": TRANSITIONS[kind]}


@router.get("/stores/{store_id}/service-requests")
async def list_requests(store_id: str, kind: str = "order", live: bool = False, user: dict = Depends(current_user)):
    if kind not in TRANSITIONS:
        raise HTTPException(422, "Invalid service type")
    return await service_snapshot(store_id, user, kind, live=live)


@router.get("/stores/{store_id}/service-report")
async def service_report(store_id: str, kind: str = "order", period: str = "all",
                         start: date | None = None, end: date | None = None,
                         page: int = Query(default=1, ge=1), size: int = Query(default=20, ge=1, le=100), search: str = Query(default="", max_length=120),
                         status: str = "all", sort: str = "newest", table: str = Query(default="", max_length=80),
                         customer: str = Query(default="", max_length=80), group: str = "all", user: dict = Depends(current_user)):
    if kind not in TRANSITIONS or (status != "all" and status not in TRANSITIONS[kind]):
        raise HTTPException(422, "Invalid service type or status")
    store = await authorize(store_id, user, "orders" if kind == "order" else "room_bookings")
    if sort not in ("newest", "oldest"):
        raise HTTPException(422, "Invalid sorting")
    if group not in ("all", "current", "history"):
        raise HTTPException(422, "Invalid request group")
    dates, start_label, end_label = report_dates(store, period, start, end)
    scope = {"store_id": store["_id"], "kind": kind, **dates}
    result = (await (await aggregate_cursor(db.service_requests, report_pipeline(
        scope, store.get("timezone") or "Asia/Kolkata", page, search, status, size=size if isinstance(size, int) else 20, sort=sort, table=table if isinstance(table, str) else "", customer=customer if isinstance(customer, str) else "", group=group))).to_list(1))[0]
    await attach_service_images(result["items"], store["_id"])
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
        "$set": {"status": body.status, "updated_at": stamp, "staff_note": body.note, **({"cancelled_by": "operator"} if body.status == "cancelled" else {})}, "$inc": {"version": 1},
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
                        payload[kind] = await service_snapshot(store_id, fresh, kind, live=True)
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
    ordering_controls: bool | None = None
    customers_view: bool | None = None
    customers_create: bool | None = None
    customers_edit: bool | None = None


@router.post("/stores/{store_id}/service-team")
async def add_staff(store_id: str, body: StaffIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "team", "manage")
    role = (await effective_perms(store, user))["role"]
    if role not in ("owner", "super_admin"):
        raise HTTPException(403, "Only the owner or Super Admin can add service staff")
    for action in ("view", "create", "edit"):
        if getattr(body, f"customers_{action}") is True:
            await authorize(store_id, user, "customers", action)
    if body.ordering_controls is True:
        await authorize(store_id, user, "ordering_controls", "manage")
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
    if body.ordering_controls is not None:
        grants["ordering_controls"] = body.ordering_controls
    for action in ("view", "create", "edit"):
        value = getattr(body, f"customers_{action}")
        if value is not None:
            grants[f"customers_{action}"] = value
    await db.store_memberships.update_one({"user_id": member["_id"], "store_id": store["_id"]},
        {"$set": {"role": "staff", **{f"service_permissions.{k}": v for k, v in grants.items()}}}, upsert=True)
    await audit(user, "team.service_access", "user", member["_id"], store_id, grants, request)
    return {"ok": True}
