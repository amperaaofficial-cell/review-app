from mongo_driver import aggregate_cursor
from admin_passwords import PasswordResetIn, reset_password
"""Store contact profiles. Identity links use accounts or private visits, never an unverified phone."""
import re
from datetime import date, datetime, time, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, EmailStr
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from core import db, oid, now, ser, authorize, current_user, require_roles, audit, normalize_phone

router = APIRouter(prefix="/api")
sa = require_roles("super_admin")


def contact_values(name, phone, email="", notes=""):
    if not name.strip():
        raise HTTPException(422, "Enter a customer name")
    try:
        normalized_phone = normalize_phone(phone)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    return {"name": name.strip(), "phone": phone.strip(), "normalized_phone": normalized_phone,
            "email": str(email or "").strip().lower(), "normalized_email": str(email or "").strip().lower(), "notes": notes.strip()}


async def service_contact(store, body, user, visit_hash):
    identity = f"account:{user['_id']}" if user else f"visit:{visit_hash}"
    scope = {"store_id": store["_id"], "identity_key": identity}
    existing = await db.store_customers.find_one(scope)
    if existing and existing.get("active") is False:
        raise HTTPException(403, "Contact the store for assistance with your customer access")
    values = contact_values(body.name, body.phone, user.get("email", "") if user else body.email)
    values.pop("notes")
    try:
        profile = await db.store_customers.find_one_and_update({**scope, "active": {"$ne": False}},
            {"$set": {**values, "updated_at": now(), "last_activity_at": now()},
             "$setOnInsert": {"created_at": now(), "source": "account" if user else "guest", "active": True,
                              "customer_id": user["_id"] if user else None}, "$inc": {"version": 1}},
            upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        profile = await db.store_customers.find_one(scope)
    if profile.get("active") is False:
        raise HTTPException(403, "Contact the store for assistance with your customer access")
    changed = [k for k, value in values.items() if not existing or existing.get(k) != value]
    if changed:
        await audit(user, "customer.checkout_update" if existing else "customer.checkout_create", "store_customer", profile["_id"], store["_id"], {"fields": changed, "source": "checkout"})
    return profile


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=30)
    email: EmailStr | None = None
    notes: str = Field(default="", max_length=500)
    version: int = Field(default=1, ge=1)


async def directory(scope, page, search, segment="all", active="all", start=None, end=None, account_status="all", size=20):
    scope = dict(scope)
    if start or end:
        if start and end and start > end:
            raise HTTPException(422, "Choose a valid customer date range")
        scope["created_at"] = {}
        if start:
            scope["created_at"]["$gte"] = datetime.combine(start, time.min, timezone.utc)
        if end:
            scope["created_at"]["$lt"] = datetime.combine(end + timedelta(days=1), time.min, timezone.utc)
    if search.strip():
        scope["$or"] = [{k: {"$regex": re.escape(search.strip()), "$options": "i"}} for k in ("name", "phone", "email")]
        digits = re.sub(r"\D", "", search)
        if len(digits) >= 3:
            scope["$or"].append({"normalized_phone": {"$regex": re.escape(digits)}})
    if active != "all":
        scope["active"] = active == "active"
    pipeline = [{"$match": scope}, {"$lookup": {
        "from": "service_requests", "let": {"cid": "$_id", "sid": "$store_id"},
        "pipeline": [{"$match": {"$expr": {"$and": [{"$eq": ["$store_customer_id", "$$cid"]}, {"$eq": ["$store_id", "$$sid"]}]}}},
                     {"$group": {"_id": "$kind", "count": {"$sum": 1}, "last": {"$max": "$created_at"}, "first": {"$min": "$created_at"},
                                  "spend": {"$sum": {"$cond": [{"$in": ["$status", ["cancelled", "declined"]]}, 0, "$total"]}}}}],
        "as": "activity"}},
        {"$addFields": {"total_orders": {"$sum": {"$map": {"input": "$activity", "as": "a", "in": {"$cond": [{"$eq": ["$$a._id", "order"]}, "$$a.count", 0]}}}},
                        "total_bookings": {"$sum": {"$map": {"input": "$activity", "as": "a", "in": {"$cond": [{"$eq": ["$$a._id", "room"]}, "$$a.count", 0]}}}},
                        "total_value": {"$sum": "$activity.spend"},
                        "first_visit_at": {"$min": "$activity.first"},
                        "last_order_at": {"$max": {"$map": {"input": "$activity", "as": "a", "in": {"$cond": [{"$eq": ["$$a._id", "order"]}, "$$a.last", None]}}}},
                        "last_booking_at": {"$max": {"$map": {"input": "$activity", "as": "a", "in": {"$cond": [{"$eq": ["$$a._id", "room"]}, "$$a.last", None]}}}}}}]
    # Without an activity filter, count first and enrich only the requested page.
    page_activity = segment not in ("orders", "bookings", "returning")
    activity_stages = pipeline[1:] if page_activity else []
    if page_activity:
        pipeline = pipeline[:1]
    if segment == "orders":
        pipeline.append({"$match": {"total_orders": {"$gt": 0}}})
    elif segment == "bookings":
        pipeline.append({"$match": {"total_bookings": {"$gt": 0}}})
    elif segment == "returning":
        pipeline.append({"$match": {"$expr": {"$gt": [{"$add": ["$total_orders", "$total_bookings"]}, 1]}}})
    elif segment == "recent":
        from datetime import timedelta
        pipeline.append({"$match": {"created_at": {"$gte": now() - timedelta(days=30)}}})
    if account_status == "guest":
        pipeline.append({"$match": {"customer_id": None}})
    elif account_status in ("active", "inactive"):
        pipeline.extend([{"$lookup": {"from": "users", "localField": "customer_id", "foreignField": "_id", "pipeline": [{"$project": {"active": 1}}], "as": "account_filter"}},
                         {"$match": {"account_filter.active": account_status == "active"}}])
    pipeline.append({"$facet": {"items": [{"$sort": {"updated_at": -1, "_id": -1}}, {"$skip": (page - 1) * size}, {"$limit": size}, *activity_stages,
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "store"}},
        {"$addFields": {"store_name": {"$arrayElemAt": ["$store.name", 0]}}},
        {"$lookup": {"from": "users", "localField": "customer_id", "foreignField": "_id", "pipeline": [{"$project": {"active": 1}}], "as": "account_status"}},
        {"$addFields": {"account_active": {"$arrayElemAt": ["$account_status.active", 0]}}},
        {"$project": {"identity_key": 0, "store": 0, "activity": 0, "account_status": 0, "account_filter": 0}}], "total": [{"$count": "n"}]}})
    result = (await (await aggregate_cursor(db.store_customers, pipeline)).to_list(1))[0]
    return {"items": ser(result["items"]), "total": result["total"][0]["n"] if result["total"] else 0, "page": page}


@router.get("/stores/{store_id}/customer-contacts")
async def contacts(store_id: str, request: Request, page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100), search: str = Query("", max_length=120),
                   segment: str = Query("all", pattern="^(all|orders|bookings|returning|recent)$"), start: date | None = None, end: date | None = None, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "customers")
    await audit(user, "customer.directory_view", "store", store_id, store_id, request=request)
    return await directory({"store_id": store["_id"]}, page, search, segment, start=start, end=end, size=size)


@router.post("/stores/{store_id}/customer-contacts")
async def add_contact(store_id: str, body: ContactIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "customers", "create")
    values = contact_values(body.name, body.phone, body.email, body.notes)
    # Only deduplicate manually entered contacts; never claim an unverified account.
    scope = {"store_id": store["_id"], "identity_key": f"manual:{values['normalized_phone']}"}
    try:
        result = await db.store_customers.update_one(scope, {"$setOnInsert": {**values, "created_at": now(), "updated_at": now(), "source": "manual", "active": True, "version": 1}}, upsert=True)
    except DuplicateKeyError:
        raise HTTPException(409, "A manually added contact with this phone already exists")
    if not result.upserted_id:
        raise HTTPException(409, "A manually added contact with this phone already exists")
    await audit(user, "customer.create", "store_customer", result.upserted_id, store_id, {"fields": ["name", "phone", "email", "notes"]}, request)
    return {"id": str(result.upserted_id)}


@router.patch("/stores/{store_id}/customer-contacts/{cid}")
async def edit_contact(store_id: str, cid: str, body: ContactIn, request: Request, user: dict = Depends(current_user)):
    store = await authorize(store_id, user, "customers", "edit")
    scope = {"_id": oid(cid), "store_id": store["_id"], "version": body.version}
    previous = await db.store_customers.find_one(scope)
    if not previous:
        raise HTTPException(409, "Contact changed or is unavailable. Refresh before editing.")
    values = contact_values(body.name, body.phone, body.email, body.notes)
    if previous.get("source") == "manual":
        values["identity_key"] = f"manual:{values['normalized_phone']}"
    try:
        doc = await db.store_customers.find_one_and_update(scope,
            {"$set": {**values, "updated_at": now()}, "$inc": {"version": 1}}, return_document=ReturnDocument.BEFORE)
    except DuplicateKeyError:
        raise HTTPException(409, "A manually added contact with this phone already exists")
    if not doc:
        raise HTTPException(409, "Contact changed or is unavailable. Refresh before editing.")
    # Record changed fields; raw contact values are deliberately excluded from audit metadata.
    await audit(user, "customer.edit", "store_customer", cid, store_id, {"fields": [k for k in values if values[k] != doc.get(k)]}, request)
    return {"ok": True}


async def contact_detail(store_id, cid, page, request, user):
    doc = await db.store_customers.find_one({"_id": oid(cid), "store_id": oid(store_id)}, {"identity_key": 0})
    if not doc:
        raise HTTPException(404, "Customer not found")
    scope = {"store_id": oid(store_id), "store_customer_id": oid(cid)}
    rows = await db.service_requests.find(scope, {"receipt_token": 0, "request_key": 0, "visit_hash": 0}).sort([("created_at", -1), ("_id", -1)]).skip((page - 1) * 20).limit(20).to_list(20)
    activity = await (await aggregate_cursor(db.service_requests, [{ "$match": scope }, {"$group": {"_id": "$kind", "count": {"$sum": 1}, "last": {"$max": "$created_at"}, "first": {"$min": "$created_at"}}}])).to_list(2)
    await audit(user, "customer.detail_view", "store_customer", cid, store_id, request=request)
    logs = await db.audit_logs.find({"entity_id": cid, "store_id": oid(store_id)}, {"ip": 0}).sort("created_at", -1).limit(20).to_list(20)
    return {"customer": ser(doc), "items": ser(rows), "total": await db.service_requests.count_documents(scope), "audit": ser(logs), "activity": ser(activity)}


@router.get("/stores/{store_id}/customer-contacts/{cid}")
async def detail(store_id: str, cid: str, request: Request, page: int = Query(1, ge=1), user: dict = Depends(current_user)):
    await authorize(store_id, user, "customers")
    return await contact_detail(store_id, cid, page, request, user)


@router.get("/super/customer-contacts")
async def global_contacts(request: Request, store_id: str = "", page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100), search: str = Query("", max_length=120),
                          active: str = Query("all", pattern="^(all|active|inactive)$"), account_status: str = Query("all", pattern="^(all|active|inactive|guest)$"),
                          segment: str = Query("all", pattern="^(all|orders|bookings|returning|recent)$"), start: date | None = None, end: date | None = None, user: dict = Depends(sa)):
    await audit(user, "customer.global_directory_view", "store_customer", meta={"store_id": store_id}, request=request)
    return await directory({"store_id": oid(store_id)} if store_id else {}, page, search, segment, active, start=start, end=end, account_status=account_status, size=size)


@router.get("/super/customer-contacts/{store_id}/{cid}")
async def global_detail(store_id: str, cid: str, request: Request, page: int = Query(1, ge=1), user: dict = Depends(sa)):
    return await contact_detail(store_id, cid, page, request, user)


class AccessIn(BaseModel):
    active: bool
    version: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=500)


@router.patch("/super/customer-contacts/{store_id}/{cid}/access")
async def contact_access(store_id: str, cid: str, body: AccessIn, request: Request, user: dict = Depends(sa)):
    result = await db.store_customers.update_one({"_id": oid(cid), "store_id": oid(store_id), "version": body.version},
        {"$set": {"active": body.active, "updated_at": now()}, "$inc": {"version": 1}})
    if not result.matched_count:
        raise HTTPException(409, "Contact changed or is unavailable")
    await audit(user, "customer.access", "store_customer", cid, store_id, {"active": body.active, "reason": body.reason}, request)
    return {"ok": True}


@router.get("/super/account-assistance")
async def assistance_requests(request: Request, page: int = Query(1, ge=1), user: dict = Depends(sa)):
    scope = {"type": "account_assistance"}
    rows = await db.notifications.find(scope).sort("created_at", -1).skip((page - 1) * 20).limit(20).to_list(20)
    users = {str(u["_id"]): u for u in await db.users.find({"_id": {"$in": [r["customer_id"] for r in rows]}}, {"name": 1, "email": 1, "active": 1, "anonymized_at": 1}).to_list(20)}
    await audit(user, "account.assistance_view", "notification", request=request)
    return {"items": [{**ser(r), "account": ser(users.get(str(r["customer_id"]), {}))} for r in rows], "total": await db.notifications.count_documents(scope)}


class ReviewIn(BaseModel):
    status: str = Field(pattern="^(reviewing|completed|pending)$")
    note: str = Field(min_length=3, max_length=1000)


@router.patch("/super/account-assistance/{rid}")
async def review_assistance(rid: str, body: ReviewIn, request: Request, user: dict = Depends(sa)):
    result = await db.notifications.update_one({"_id": oid(rid), "type": "account_assistance"},
        {"$set": {"status": body.status, "review_note": body.note, "updated_at": now(), "reviewer_id": user["_id"]}})
    if not result.matched_count:
        raise HTTPException(404, "Request not found")
    await audit(user, "account.assistance_review", "notification", rid, meta={"status": body.status}, request=request)
    return {"ok": True}


class AccountActionIn(BaseModel):
    action: str = Field(pattern="^(deactivate|reactivate|anonymize)$")
    reason: str = Field(min_length=3, max_length=500)
    anonymize_history: bool = False


@router.post("/super/customer-accounts/{uid}/action")
async def account_action(uid: str, body: AccountActionIn, request: Request, user: dict = Depends(sa)):
    if body.anonymize_history and body.action != "anonymize":
        raise HTTPException(422, "Historical contact redaction requires anonymization")
    account = await db.users.find_one({"_id": oid(uid), "role": "customer"})
    if not account:
        raise HTTPException(404, "Customer account not found")
    if body.action == "reactivate" and (account.get("anonymized_at") or account.get("deleted_at")):
        raise HTTPException(409, "An anonymized or deleted account cannot be reactivated")
    values = {"active": body.action == "reactivate", "updated_at": now()}
    updates = {"$set": values, "$inc": {"token_version": 1}}
    if body.action == "anonymize":
        values.update(name="Anonymized customer", email=f"anonymized-{uid}@deleted.local", phone="", password_hash="", anonymized_at=now())
        updates["$unset"] = {key: "" for key in ("google_sub", "google_email", "avatar_url")}
        await db.store_customers.update_many({"customer_id": oid(uid)}, {"$set": {"name": "Anonymized customer", "phone": "", "email": "", "normalized_phone": "", "normalized_email": "", "notes": "", "active": False, "updated_at": now()}, "$inc": {"version": 1}})
        await db.customer_prefs.update_many({"customer_id": oid(uid)}, {"$set": {"consent": False, "marketing": {}, "updated_at": now()},
            "$unset": {"birthday": "", "favorite_note": "", "preferred_language": ""}})
        if body.anonymize_history:
            # Explicit retention review removes contact snapshots, never request IDs or financial values.
            await db.service_requests.update_many({"customer_id": oid(uid)}, [{"$set": {
                "name": "Anonymized customer", "phone": "", "email": "", "notes": "", "staff_note": "",
                "history": {"$map": {"input": {"$ifNull": ["$history", []]}, "as": "event", "in": {"$mergeObjects": ["$$event", {"note": "Redacted after privacy review"}]}}},
                "updated_at": now(), "version": {"$add": [{"$ifNull": ["$version", 1]}, 1]}}}])
            await db.bookings.update_many({"customer_id": oid(uid)}, {"$set": {"name": "Anonymized customer", "customer_name": "Anonymized customer", "phone": "", "email": "", "customer_email": "", "notes": "", "updated_at": now()}})
    account_scope = {"_id": oid(uid), "role": "customer"}
    if body.action == "reactivate":
        account_scope.update(anonymized_at=None, deleted_at=None)
    result = await db.users.update_one(account_scope, updates)
    if not result.matched_count:
        raise HTTPException(409, "Account changed or is no longer eligible for this action")
    await audit(user, f"account.{body.action}", "user", uid, meta={"reason": body.reason, "history_contact_redacted": body.anonymize_history, "retained": "Historical financial, booking and audit records"}, request=request)
    return {"ok": True}


@router.post("/stores/{store_id}/customer-contacts/{cid}/password")
async def reset_customer_password(store_id: str, cid: str, body: PasswordResetIn, request: Request,
                                  user: dict = Depends(current_user)):
    if user.get("role") not in ("store_admin", "super_admin"):
        raise HTTPException(403, "Administrator access required")
    store = await authorize(store_id, user, "customers", "edit")
    contact = await db.store_customers.find_one({"_id": oid(cid), "store_id": store["_id"], "active": {"$ne": False}})
    if not contact or not contact.get("customer_id"):
        raise HTTPException(404, "This contact has no linked customer account")
    return await reset_password(db, {"_id": contact["customer_id"], "role": "customer", "anonymized_at": None, "deleted_at": None}, body, user, request, store["_id"])
