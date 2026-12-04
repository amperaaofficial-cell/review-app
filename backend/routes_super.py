from review_topic_normalization import normalize_topic
from mongo_driver import aggregate_cursor
from admin_passwords import PasswordResetIn, reset_password
from store_codes import insert_store_with_code, store_conflict_message
from table_pagination import table_find, table_result, table_window
from uuid import UUID
import json
import csv
import io
import re
import os
import secrets
from typing import Optional, List, Literal
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import httpx
from fastapi import APIRouter, Request, Depends, HTTPException, UploadFile, File, Form
from pydantic import BaseModel, Field, EmailStr
from pymongo import ReturnDocument, UpdateOne, DeleteOne
from pymongo.errors import DuplicateKeyError, BulkWriteError

from core import (db, now, ser, oid, require_roles, audit, hash_password, text_hash, slugify, page_args,
                  get_settings, DEFAULT_FEATURES, DEFAULT_OWNER_PERMS)
from routes_store import StoreIn, clean_store_update, build_analytics

from review_cooldowns import cooldown_lookup
from routes_review_analytics import Filters, inventory_lookup
from review_template_scope import library_store_scope, template_scope, recipient_lookup

router = APIRouter(prefix="/api/super")
sa = require_roles("super_admin")


@router.get("/dashboard")
async def dashboard(days: int = 30, start: Optional[str] = None, end: Optional[str] = None, user: dict = Depends(sa)):
    a = await build_analytics({}, days, start, end)
    since = datetime.fromisoformat(a["range"]["start"]).replace(tzinfo=ZoneInfo("Asia/Kolkata"))
    until = datetime.fromisoformat(a["range"]["end"]).replace(tzinfo=ZoneInfo("Asia/Kolkata")) + timedelta(days=1)
    top = await (await aggregate_cursor(db.analytics_events, [
        {"$match": {"type": "page_view", "created_at": {"$gte": since, "$lt": until}}}, {"$group": {"_id": "$store_id", "n": {"$sum": 1}}},
        {"$sort": {"n": -1}}, {"$limit": 5},
        {"$lookup": {"from": "stores", "localField": "_id", "foreignField": "_id", "as": "s"}},
        {"$project": {"n": 1, "name": {"$arrayElemAt": ["$s.name", 0]}}}])).to_list(5)
    recent = await db.audit_logs.find().sort("created_at", -1).limit(8).to_list(8)
    return {**a, "counts": {
        "stores": await db.stores.count_documents({}),
        "active_stores": await db.stores.count_documents({"status": "active"}),
        "users": await db.users.count_documents({}),
        "customers": await db.users.count_documents({"role": "customer"}),
        "templates": await db.review_templates.count_documents({}),
        "in_cooldown": await db.review_cooldowns.count_documents({"cooldown_status": "active", "cooldown_expires_at": {"$gt": now()}}),
    }, "top_stores": ser(top), "recent": ser(recent)}


# ---------- stores ----------

class OwnerIn(BaseModel):
    email: EmailStr
    name: str = Field(default="Store Owner", max_length=80)
    password: Optional[str] = Field(default=None, min_length=8, max_length=200)


class StoreCreate(StoreIn):
    owner: Optional[OwnerIn] = None


def store_review_inventory():
    return [inventory_lookup(Filters(as_of=now())),
        {"$set": {"review_total": {"$sum": "$inventory.total_templates"}, "review_cooldown": {"$sum": "$inventory.cooldown"}}},
        {"$set": {"review_available": {"$subtract": ["$review_total", "$review_cooldown"]}}},
        {"$set": {"review_remaining_percentage": {"$cond": [{"$gt": ["$review_total", 0]},
            {"$multiply": [{"$divide": ["$review_available", "$review_total"]}, 100]}, 0]}}}]


@router.get("/stores/review-alerts")
async def store_review_alerts(user: dict = Depends(sa)):
    # Active-store count, independent of the store table's filters or current page.
    rows = await (await aggregate_cursor(db.stores, [{"$match": {"status": "active"}}, *store_review_inventory(),
        {"$match": {"$expr": {"$lte": [{"$multiply": ["$review_available", 100]},
                                       {"$multiply": ["$review_total", 40]}]}}},
        {"$count": "count"}], allowDiskUse=True)).to_list(1)
    return {"count": rows[0]["count"] if rows else 0, "threshold_percentage": 40}


@router.get("/stores")
async def list_stores(q: str = "", status: str = "", page: int = 1, size: int = 20,
                      sort: Literal["newest", "reviews_remaining"] = "newest", user: dict = Depends(sa)):
    f = {}
    if q:
        rq = re.escape(q)
        f["$or"] = [{"name": {"$regex": rq, "$options": "i"}}, {"slug": {"$regex": rq, "$options": "i"}}]
        if re.fullmatch(r"[0-9]{4}", q):
            f["$or"].append({"store_code": int(q)})
    if status:
        f["status"] = status
    skip, size = page_args(page, size)
    inventory = store_review_inventory()
    pagination = [{"$skip": skip}, {"$limit": size}]
    # Low-stock ordering must run before pagination across every matching store.
    ordering = ([*inventory, {"$sort": {"review_remaining_percentage": 1, "review_available": 1, "name": 1, "_id": 1}}, *pagination]
                if sort == "reviews_remaining" else [{"$sort": {"created_at": -1, "_id": 1}}, *pagination, *inventory])
    items = await (await aggregate_cursor(db.stores, [{"$match": f}, *ordering, {"$project": {
        "name": 1, "store_code": 1, "slug": 1, "industry": 1, "status": 1, "logo_url": 1, "primary_color": 1,
        "expiry_date": 1, "start_date": 1, "features": 1, "created_at": 1,
        "review_total": 1, "review_available": 1, "review_cooldown": 1, "review_remaining_percentage": 1}}], allowDiskUse=True)).to_list(size)
    return {"items": ser(items), "total": await db.stores.count_documents(f)}


@router.get("/stores/all")
async def all_stores(user: dict = Depends(sa)):
    return ser(await db.stores.find({}, {"name": 1, "store_code": 1, "slug": 1, "industry": 1}).sort("name", 1).to_list(2000))


async def upsert_owner(store_id, body: OwnerIn, user, request):
    email = body.email.lower()
    existing = await db.users.find_one({"email": email})
    if existing and existing["role"] != "store_admin":
        raise HTTPException(409, "This email belongs to a non store-admin account")
    if existing:
        if body.password:
            await db.users.update_one({"_id": existing["_id"]}, {"$set": {"password_hash": hash_password(body.password)},
                                                                "$inc": {"token_version": 1}})
            await audit(user, "owner.password_reset", "user", existing["_id"], store_id, request=request)
        uid = existing["_id"]
    else:
        if not body.password:
            raise HTTPException(422, "Password is required for a new owner account")
        uid = (await db.users.insert_one({"email": email, "name": body.name, "role": "store_admin", "active": True,
                                          "token_version": 0, "password_hash": hash_password(body.password),
                                          "created_at": now()})).inserted_id
        await audit(user, "owner.create", "user", uid, store_id, {"email": email}, request)
    await db.store_memberships.update_one({"user_id": uid, "store_id": store_id},
                                          {"$setOnInsert": {"role": "owner", "created_at": now()}}, upsert=True)
    return uid


@router.post("/stores")
async def create_store(body: StoreCreate, request: Request, user: dict = Depends(sa)):
    data = clean_store_update(body, user, None)
    data.pop("owner", None)
    if not data.get("name"):
        raise HTTPException(422, "Name is required")
    data["slug"] = data.get("slug") or slugify(data["name"])
    settings = await get_settings()
    doc = {"features": dict(DEFAULT_FEATURES), "owner_permissions": dict(DEFAULT_OWNER_PERMS), "status": "active",
           "primary_color": "#2563EB", "secondary_color": "#0F172A", "social_links": [], "gallery": [],
           "default_language": settings.get("default_language", "en"), "catalog_label": "Menu",
           "enabled_languages": [settings.get("default_language", "en")], "show_amperaa_branding": True, "timezone": "Asia/Kolkata",
           **data, "created_at": now(), "updated_at": now(), "created_by": user["_id"]}
    try:
        doc["_id"] = await insert_store_with_code(db, doc)
    except DuplicateKeyError as error:
        raise HTTPException(409, store_conflict_message(error))
    if body.owner:
        await upsert_owner(doc["_id"], body.owner, user, request)
    await audit(user, "store.create", "store", doc["_id"], doc["_id"], {"slug": doc["slug"], "store_code": doc["store_code"]}, request)
    return ser(doc)


@router.post("/stores/{store_id}/owner")
async def set_owner(store_id: str, body: OwnerIn, request: Request, user: dict = Depends(sa)):
    store = await db.stores.find_one({"_id": oid(store_id)})
    if not store:
        raise HTTPException(404, "Store not found")
    uid = await upsert_owner(store["_id"], body, user, request)
    return {"ok": True, "user_id": str(uid)}


@router.get("/stores/{store_id}/owners")
async def list_store_owners(store_id: str, page: int = 1, size: int = 20, user: dict = Depends(sa)):
    sid = oid(store_id)
    if not await db.stores.find_one({"_id": sid}, {"_id": 1}):
        raise HTTPException(404, "Store not found")
    memberships, total = await table_find(db.store_memberships, {"store_id": sid}, [("_id", -1)], page, size)
    users = await db.users.find({"_id": {"$in": [m["user_id"] for m in memberships]}}, {"name": 1, "email": 1, "last_login_at": 1}).to_list(size)
    by_id = {u["_id"]: u for u in users}
    return table_result([by_id[m["user_id"]] for m in memberships if m["user_id"] in by_id], total, page, size)


@router.delete("/stores/{store_id}/owners/{user_id}")
async def remove_owner(store_id: str, user_id: str, request: Request, user: dict = Depends(sa)):
    r = await db.store_memberships.delete_one({"store_id": oid(store_id), "user_id": oid(user_id)})
    if not r.deleted_count:
        raise HTTPException(404, "Owner membership not found")
    await audit(user, "owner.remove", "user", user_id, store_id, request=request)
    return {"ok": True}


# ---------- categories ----------

class CatIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    catalog_label: str = Field(default="Catalog", max_length=30)


@router.get("/categories")
async def categories(page: int | None = None, size: int = 20, user: dict = Depends(require_roles("super_admin", "store_admin"))):
    rows, total = await table_find(db.categories, {}, [("name", 1)], page, size, 500)
    return table_result(rows, total, page, size)


@router.post("/categories")
async def add_cat(body: CatIn, request: Request, user: dict = Depends(sa)):
    doc = {"name": body.name, "slug": slugify(body.name), "catalog_label": body.catalog_label, "created_at": now()}
    try:
        doc["_id"] = (await db.categories.insert_one(doc)).inserted_id
    except DuplicateKeyError:
        raise HTTPException(409, "Category already exists")
    await audit(user, "category.create", "category", doc["_id"], request=request)
    return ser(doc)


@router.patch("/categories/{cid}")
async def edit_cat(cid: str, body: CatIn, request: Request, user: dict = Depends(sa)):
    r = await db.categories.find_one_and_update({"_id": oid(cid)}, {"$set": {"name": body.name, "catalog_label": body.catalog_label}},
                                               return_document=ReturnDocument.AFTER)
    if not r:
        raise HTTPException(404, "Not found")
    await audit(user, "category.update", "category", cid, request=request)
    return ser(r)


@router.delete("/categories/{cid}")
async def del_cat(cid: str, request: Request, user: dict = Depends(sa)):
    c = await db.categories.find_one({"_id": oid(cid)})
    if not c:
        raise HTTPException(404, "Not found")
    if await db.stores.count_documents({"industry": c["slug"]}):
        raise HTTPException(409, "Category is used by stores")
    await db.categories.delete_one({"_id": c["_id"]})
    await audit(user, "category.delete", "category", cid, request=request)
    return {"ok": True}


# ---------- review templates ----------

class TemplateIn(BaseModel):
    text: str = Field(min_length=10, max_length=1500)
    rating: int = Field(ge=1, le=5)
    language: str = Field(default="en", pattern="^(en|hi|gu)$")
    industry: Optional[str] = Field(default="", max_length=60)
    tags: List[str] = Field(default_factory=list, max_length=15)
    is_global: bool = True
    store_ids: List[str] = Field(default_factory=list)
    active: bool = True


def tmpl_doc(text, rating, language, industry, tags, source, user, is_global=True, store_ids=None, active=True):
    stored_tags = [t.strip().lower() for t in tags if t.strip()][:15]
    return {"text": text.strip(), "hash": text_hash(text), "rating": rating, "language": (language or "en").lower(),
            "industry": slugify(industry or ""), "tags": stored_tags, "tags_source": stored_tags,
            "tags_normalized": sorted({normalize_topic(tag) for tag in stored_tags if normalize_topic(tag)}),
            "source": source, "is_global": is_global, "store_ids": store_ids or [], "active": active,
            "created_by": user["_id"], "created_at": now()}


def tmpl_filter(rating=None, industry=None, language=None, tag=None, store_id=None, q=None, active=None):
    f = {}
    if rating:
        f["rating"] = rating
    if industry:
        f["industry"] = industry
    if language:
        f["language"] = language
    if tag:
        f["tags"] = tag.lower()
    if store_id:
        f["store_ids"] = oid(store_id)
    if q:
        f["text"] = {"$regex": re.escape(q), "$options": "i"}
    if active is not None:
        f["active"] = active
    return f


@router.get("/templates")
async def list_templates(rating: Optional[int] = None, industry: Optional[str] = None, language: Optional[str] = None,
                         tag: Optional[str] = None, store_id: Optional[str] = None, q: Optional[str] = None,
                         usage: Optional[str] = None, page: int = 1, size: int = 25, user: dict = Depends(sa)):
    f = tmpl_filter(rating, industry, language, tag, store_id, q)
    if store_id:
        store = await db.stores.find_one({"_id": oid(store_id)})
        if not store:
            raise HTTPException(404, "Store not found")
        f.pop("store_ids", None)
        f = {"$and": [f, library_store_scope(store)]}
    skip, size = page_args(page, size)
    pipe = [{"$match": f}, {"$sort": {"created_at": -1}},
            (cooldown_lookup(oid(store_id), active_only=False) if store_id else cooldown_lookup(active_only=False)),
            {"$addFields": {"next_eligible_at": {"$max": {"$map": {"input": "$u", "as": "usage", "in": {
                                "$cond": [{"$eq": ["$$usage.cooldown_status", "active"]}, "$$usage.cooldown_expires_at", None]}}}},
                            "uses": {"$sum": "$u.uses"}}}]
    t = now()
    if usage == "cooldown":
        pipe.append({"$match": {"next_eligible_at": {"$gt": t}}})
    elif usage == "available":
        pipe.append({"$match": {"$or": [{"next_eligible_at": None}, {"next_eligible_at": {"$lte": t}}]}})
    elif usage == "never":
        pipe.append({"$match": {"uses": 0}})
    pipe += [{"$project": {"u": 0}}, {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": skip}, {"$limit": size}]}}]
    r = (await (await aggregate_cursor(db.review_templates, pipe)).to_list(1))[0]
    return {"items": ser(r["items"]), "total": r["total"][0]["n"] if r["total"] else 0}


@router.post("/templates")
async def add_template(body: TemplateIn, request: Request, user: dict = Depends(sa)):
    sids = [oid(s) for s in body.store_ids]
    doc = tmpl_doc(body.text, body.rating, body.language, body.industry, body.tags, "manual", user, body.is_global, sids, body.active)
    try:
        doc["_id"] = (await db.review_templates.insert_one(doc)).inserted_id
    except DuplicateKeyError:
        raise HTTPException(409, "An identical template (same normalized text) already exists")
    await audit(user, "template.create", "review_template", doc["_id"], request=request)
    return ser(doc)


@router.patch("/templates/{tid}")
async def edit_template(tid: str, body: TemplateIn, request: Request, user: dict = Depends(sa)):
    old = await db.review_templates.find_one({"_id": oid(tid)})
    if not old:
        raise HTTPException(404, "Not found")
    upd = tmpl_doc(body.text, body.rating, body.language, body.industry, body.tags, old.get("source", "manual"), user,
                   body.is_global, [oid(s) for s in body.store_ids], body.active)
    for k in ("created_by", "created_at", "source"):
        upd.pop(k)
    upd["excluded_store_ids"] = [sid for sid in old.get("excluded_store_ids", []) if sid not in upd["store_ids"]]
    upd["updated_at"] = now()
    try:
        r = await db.review_templates.find_one_and_update({"_id": old["_id"]}, {"$set": upd}, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        raise HTTPException(409, "Another template already has this text")
    await audit(user, "template.update", "review_template", tid, request=request)
    return ser(r)


@router.delete("/templates/{tid}")
async def del_template(tid: str, request: Request, store_id: Optional[str] = None, user: dict = Depends(sa)):
    if not await db.review_templates.find_one({"_id": oid(tid)}, {"_id": 1}):
        raise HTTPException(404, "Not found")
    result = await execute_template_removal([oid(tid)], store_id)
    if result["skipped"]:
        raise HTTPException(409, "This review is available in other stores. Select a store to remove it only there.")
    await audit(user, "template.delete", "review_template", tid, meta=result, request=request)
    return {"ok": True, **result}


class BulkDeleteTemplatesIn(BaseModel):
    template_ids: List[str] = Field(min_length=1, max_length=1000)
    store_id: Optional[str] = None


@router.post("/templates/bulk-delete")
async def bulk_delete_templates(body: BulkDeleteTemplatesIn, request: Request, user: dict = Depends(sa)):
    # Validate the entire selection before deleting anything; preserve usage and cooldown history.
    try:
        ids = list(dict.fromkeys(oid(tid) for tid in body.template_ids))
    except HTTPException:
        raise HTTPException(422, "Invalid review template ID in selection")
    result = await execute_template_removal(ids, body.store_id)
    await audit(user, "template.bulk_delete", "review_template", meta={
        "template_ids": [str(tid) for tid in ids], "requested": len(ids), **result}, request=request)
    return {**result, "requested": len(ids)}


async def store_template_removal_scope(store_id):
    sid = oid(store_id)
    store = await db.stores.find_one({"_id": sid})
    if not store:
        raise HTTPException(404, "Store not found")
    # Removal covers disabled languages too, so enabling one later cannot bring
    # back reviews the administrator explicitly removed from this store.
    return store, template_scope(store)


def template_removal_plan(match):
    return [{"$match": match}, {"$sort": {"_id": 1}}, recipient_lookup(now(), include_disabled_languages=True),
        {"$set": {"hard_delete": {"$or": [
            {"$lte": [{"$ifNull": [{"$arrayElemAt": ["$recipients.stores", 0]}, 0]}, 1]},
            {"$eq": [{"$ifNull": [{"$arrayElemAt": ["$recipients.available_stores", 0]}, 0]}, 0]}]}}}]


async def execute_template_removal(ids=None, store_id=None):
    match = {"_id": {"$in": ids}} if ids is not None else {}
    store = None
    if store_id:
        store, scope = await store_template_removal_scope(store_id)
        match = {"$and": [match, scope]}
    result = {"deleted": 0, "unassigned": 0, "removed": 0, "skipped": 0}
    operations = []
    async def flush():
        if operations:
            written = await db.review_templates.bulk_write(operations, ordered=True)
            result["deleted"] += written.deleted_count
            result["unassigned"] += written.modified_count
            operations.clear()
    # Stream bounded batches; plan again at execution, never trust the preview.
    async for template in (await aggregate_cursor(db.review_templates, template_removal_plan(match), allowDiskUse=True)).batch_size(100):
        # Guard against concurrent scope edits between classification and mutation.
        guard = {"_id": template["_id"], "$expr": {"$and": [
            {"$eq": [{"$ifNull": ["$store_ids", []]}, template.get("store_ids", [])]},
            {"$eq": [{"$ifNull": ["$excluded_store_ids", []]}, template.get("excluded_store_ids", [])]},
            {"$eq": [{"$ifNull": ["$is_global", False]}, template.get("is_global", False)]}]}}
        if template["hard_delete"]:
            operations.append(DeleteOne(guard))
        elif store:
            operations.append(UpdateOne(guard, {"$pull": {"store_ids": store["_id"]},
                "$addToSet": {"excluded_store_ids": store["_id"]}}))
        else:
            result["skipped"] += 1
        if len(operations) >= 100:
            await flush()
    await flush()
    result["removed"] = result["deleted"]+result["unassigned"]
    return result


@router.get("/stores/{store_id}/templates/delete-all-preview")
async def preview_store_template_removal(store_id: str, user: dict = Depends(sa)):
    store, scope = await store_template_removal_scope(store_id)
    rows = await (await aggregate_cursor(db.review_templates, [*template_removal_plan(scope), {"$group": {"_id": None,
        "total": {"$sum": 1}, "deletable": {"$sum": {"$cond": ["$hard_delete", 1, 0]}}}}], allowDiskUse=True)).to_list(1)
    total, deletable = (rows[0]["total"], rows[0]["deletable"]) if rows else (0, 0)
    return {"store_id": str(store["_id"]), "store_name": store["name"], "total": total,
            "delete_count": deletable, "unassign_count": total-deletable}


@router.post("/stores/{store_id}/templates/delete-all")
async def remove_all_store_templates(store_id: str, request: Request, user: dict = Depends(sa)):
    store, scope = await store_template_removal_scope(store_id)
    result = {"store_id": str(store["_id"]), **await execute_template_removal(store_id=store_id)}
    await audit(user, "template.store_remove_all", "store", store["_id"], store["_id"], result, request)
    return result


CSV_MAX_BYTES = 10 * 1024 * 1024
CSV_PART_BYTES = 3 * 1024 * 1024
CSV_MAX_ROWS = 25_000


def parse_csv(raw: bytes):
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(422, "File must be UTF-8 encoded CSV")
    reader = csv.DictReader(io.StringIO(text, newline=""))
    cols = [c.strip().lower() for c in (reader.fieldnames or [])]
    if "rating" not in cols or "text" not in cols:
        raise HTTPException(422, "CSV header must be: rating,text,language,tags,industry")
    rows = []
    for i, r in enumerate(reader, start=2):
        r = {(k or "").strip().lower(): (v or "").strip() if isinstance(v, str) else "" for k, v in r.items()}
        err = None
        try:
            rating = int(r.get("rating", ""))
            if rating < 1 or rating > 5:
                raise ValueError
        except ValueError:
            rating, err = None, "Rating must be a whole number 1-5"
        txt = r.get("text", "")
        if not err and len(txt) < 10:
            err = "Text must be at least 10 characters"
        if not err and len(txt) > 1500:
            err = "Text exceeds 1500 characters"
        if not err and (r.get("language") or "en").lower() not in ("en", "hi", "gu"):
            err = "Language must be en, hi or gu"
        tags = [t for t in (r.get("tags", "").replace("|", ";").split(";")) if t.strip()]
        rows.append({"line": i, "rating": rating, "text": txt, "language": (r.get("language") or "en").lower()[:10],
                     "tags": tags, "industry": r.get("industry", ""), "error": err})
        if len(rows) > CSV_MAX_ROWS:
            raise HTTPException(422, "Maximum 25,000 rows per import")
    return rows


@router.post("/templates/import")
async def import_csv(request: Request, file: UploadFile = File(...), dry_run: bool = Form(True),
                     is_global: bool = Form(True), store_ids: str = Form(""), upload_id: Optional[UUID] = Form(None),
                     part: int = Form(0, ge=0, le=3), parts: int = Form(1, ge=1, le=4), user: dict = Depends(sa)):
    limit = CSV_PART_BYTES if upload_id else CSV_MAX_BYTES
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise HTTPException(413, "CSV exceeds the upload size limit (10 MB per file)")
    if upload_id:
        if part >= parts or (part < parts - 1 and len(raw) != CSV_PART_BYTES):
            raise HTTPException(422, "Invalid CSV upload part")
        if part * CSV_PART_BYTES + len(raw) > CSV_MAX_BYTES:
            raise HTTPException(413, "Maximum CSV file size is 10 MB")
        prefix = f"{user['_id']}:{upload_id}:"
        chunks = db.csv_import_parts
        if part < parts - 1:
            await chunks.create_index("expires_at", expireAfterSeconds=0)
            await chunks.replace_one({"_id": prefix + str(part)}, {"data": raw, "expires_at": now() + timedelta(hours=1)}, upsert=True)
            return {"received": part}
        keys = [prefix + str(i) for i in range(part)]
        saved = await chunks.find({"_id": {"$in": keys}}).sort("_id", 1).to_list(4)
        if len(saved) != part:
            raise HTTPException(422, "Incomplete CSV upload. Please upload the file again.")
        raw = b"".join(chunk["data"] for chunk in saved) + raw
        await chunks.delete_many({"_id": {"$in": keys}})
    rows = parse_csv(raw)
    sids = [oid(s) for s in store_ids.split(",") if s.strip()]
    seen, hashes = set(), []
    for r in rows:
        if r["error"]:
            r["status"] = "invalid"
            continue
        h = text_hash(r["text"])
        r["hash"] = h
        if h in seen:
            r["status"], r["error"] = "duplicate", "Duplicate within file"
        else:
            seen.add(h)
            hashes.append(h)
            r["status"] = "new"
    existing = {d["hash"] for d in await db.review_templates.find({"hash": {"$in": hashes}}, {"hash": 1}).to_list(len(hashes) or 1)}
    for r in rows:
        if r.get("status") == "new" and r["hash"] in existing:
            r["status"], r["error"] = "duplicate", "Already in library (linked to same cooldown identity)"
    summary = {s: sum(1 for r in rows if r["status"] == s) for s in ("new", "duplicate", "invalid")}
    if dry_run:
        preview = []
        preview_bytes = 0
        for row in rows[:1000]:
            item = {k: v for k, v in row.items() if k != "hash"}
            preview_bytes += len(json.dumps(item).encode())
            if preview_bytes > CSV_PART_BYTES:
                break
            preview.append(item)
        return {"summary": summary, "rows": preview}
    docs = [tmpl_doc(r["text"], r["rating"], r["language"], r["industry"], r["tags"], "csv", user, is_global and not sids, sids)
            for r in rows if r["status"] == "new"]
    created = 0
    if docs:
        try:
            created = len((await db.review_templates.insert_many(docs, ordered=False)).inserted_ids)
        except BulkWriteError as e:
            created = e.details.get("nInserted", 0)
    dup_hashes = [r["hash"] for r in rows if r["status"] == "duplicate" and r.get("hash")]
    if sids and dup_hashes:
        await db.review_templates.update_many({"hash": {"$in": dup_hashes}}, {
            "$set": {"is_global": False}, "$addToSet": {"store_ids": {"$each": sids}}, "$pull": {"excluded_store_ids": {"$in": sids}}})
    result = {"created": created, "skipped": summary["duplicate"] + (len(docs) - created), "invalid": summary["invalid"]}
    await audit(user, "template.import", "review_template", meta={**result, "file": file.filename}, request=request)
    return result


class AssignIn(BaseModel):
    template_ids: List[str] = Field(default_factory=list)
    filter: Optional[dict] = None
    store_ids: List[str] = Field(min_length=1)
    action: str = "assign"


@router.post("/templates/assign")
async def assign(body: AssignIn, request: Request, user: dict = Depends(sa)):
    sids = [oid(s) for s in body.store_ids]
    if body.template_ids:
        f = {"_id": {"$in": [oid(t) for t in body.template_ids]}}
    elif body.filter:
        fl = body.filter
        f = tmpl_filter(fl.get("rating"), fl.get("industry"), fl.get("language"), fl.get("tag"))
    else:
        raise HTTPException(422, "Select templates or provide a filter")
    op = ({"$set": {"is_global": False}, "$addToSet": {"store_ids": {"$each": sids}}, "$pull": {"excluded_store_ids": {"$in": sids}}}
          if body.action == "assign" else {"$pull": {"store_ids": {"$in": sids}}, "$addToSet": {"excluded_store_ids": {"$each": sids}}})
    r = await db.review_templates.update_many(f, op)
    await audit(user, f"template.{body.action}", "review_template", meta={"matched": r.matched_count, "stores": body.store_ids}, request=request)
    return {"matched": r.matched_count, "modified": r.modified_count}


@router.get("/usage")
async def usage(store_id: Optional[str] = None, page: int = 1, size: int = 25, user: dict = Depends(sa)):
    f = {"store_id": oid(store_id)} if store_id else {}
    skip, size = page_args(page, size)
    ev = await (await aggregate_cursor(db.review_usage_events, [
        {"$match": f}, {"$sort": {"copied_at": -1}}, {"$skip": skip}, {"$limit": size},
        {"$lookup": {"from": "review_templates", "localField": "template_id", "foreignField": "_id", "as": "t"}},
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "s"}},
        {"$project": {"rating": 1, "copied_at": 1, "next_eligible_at": 1, "edited": 1,
                      "text": {"$arrayElemAt": ["$t.text", 0]}, "store": {"$arrayElemAt": ["$s.name", 0]}}}])).to_list(size)
    return {"items": ser(ev), "total": await db.review_usage_events.count_documents(f)}


# ---------- domains ----------

class DomainIn(BaseModel):
    store_id: str
    hostname: str = Field(min_length=4, max_length=253)


def cf_ready():
    return bool(os.environ.get("CF_API_TOKEN") and os.environ.get("CF_ZONE_ID"))


@router.get("/domains")
async def domains(user: dict = Depends(sa)):
    ds = await (await aggregate_cursor(db.store_domains, [
        {"$sort": {"created_at": -1}},
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "s"}},
        {"$addFields": {"store_name": {"$arrayElemAt": ["$s.name", 0]}}}, {"$project": {"s": 0}}])).to_list(500)
    return {"items": ser(ds), "cloudflare_configured": cf_ready(),
            "cname_target": os.environ.get("CNAME_TARGET", "")}


@router.post("/domains")
async def add_domain(body: DomainIn, request: Request, user: dict = Depends(sa)):
    host = body.hostname.lower().strip().strip(".")
    import re
    if not re.match(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$", host):
        raise HTTPException(422, "Enter a valid hostname like reviews.mybusiness.com")
    store = await db.stores.find_one({"_id": oid(body.store_id)})
    if not store:
        raise HTTPException(404, "Store not found")
    doc = {"store_id": store["_id"], "hostname": host, "status": "pending_dns", "verification_token": secrets.token_hex(16),
           "created_at": now(), "last_checked_at": None, "error": None}
    try:
        doc["_id"] = (await db.store_domains.insert_one(doc)).inserted_id
    except DuplicateKeyError:
        raise HTTPException(409, "Hostname already registered")
    await audit(user, "domain.create", "store_domain", doc["_id"], store["_id"], {"hostname": host}, request)
    return ser(doc)


async def _cf_hostname(d):
    headers = {"Authorization": f"Bearer {os.environ['CF_API_TOKEN']}"}
    base = f"https://api.cloudflare.com/client/v4/zones/{os.environ['CF_ZONE_ID']}/custom_hostnames"
    async with httpx.AsyncClient(timeout=15) as c:
        if d.get("cf_hostname_id"):
            r = await c.get(f"{base}/{d['cf_hostname_id']}", headers=headers)
        else:
            r = await c.post(base, headers=headers, json={"hostname": d["hostname"], "ssl": {"method": "http", "type": "dv"}})
        data = r.json()
        if not data.get("success"):
            raise HTTPException(502, f"Cloudflare error: {data.get('errors')}")
        return data["result"]


@router.post("/domains/{did}/verify")
async def verify_domain(did: str, request: Request, user: dict = Depends(sa)):
    import dns.resolver
    d = await db.store_domains.find_one({"_id": oid(did)})
    if not d:
        raise HTTPException(404, "Not found")
    upd = {"last_checked_at": now(), "error": None}
    try:
        answers = dns.resolver.resolve(f"_amperaa.{d['hostname']}", "TXT", lifetime=5)
        txt_ok = any(d["verification_token"] in b"".join(a.strings).decode() for a in answers)
    except Exception:
        txt_ok = False
    if not txt_ok:
        upd.update(status="pending_dns", error=f"TXT record _amperaa.{d['hostname']} not found or mismatched")
    else:
        if cf_ready():
            res = await _cf_hostname(d)
            upd["cf_hostname_id"] = res["id"]
            upd["ssl_status"] = (res.get("ssl") or {}).get("status")
        try:
            async with httpx.AsyncClient(timeout=8) as c:
                r = await c.get(f"https://{d['hostname']}/api/health")
            live = r.status_code == 200 and r.json().get("app") == "amperaa-review"
        except Exception:
            live = False
        if live:
            upd["status"] = "active"
        else:
            upd["status"] = "ssl_pending"
            upd["error"] = "DNS verified. Waiting for SSL/proxy: https://%s/api/health not reachable yet" % d["hostname"] + \
                ("" if cf_ready() else " (Cloudflare for SaaS credentials not configured)")
    r = await db.store_domains.find_one_and_update({"_id": d["_id"]}, {"$set": upd}, return_document=ReturnDocument.AFTER)
    await audit(user, "domain.verify", "store_domain", did, d["store_id"], {"status": upd["status"]}, request)
    return ser(r)


@router.delete("/domains/{did}")
async def del_domain(did: str, request: Request, user: dict = Depends(sa)):
    d = await db.store_domains.find_one_and_delete({"_id": oid(did)})
    if not d:
        raise HTTPException(404, "Not found")
    await audit(user, "domain.delete", "store_domain", did, d["store_id"], {"hostname": d["hostname"]}, request)
    return {"ok": True}


# ---------- stamps global, audit, settings ----------

@router.get("/stamps")
async def stamps_global(programs_page: int = 1, programs_size: int = 20, transactions_page: int = 1, transactions_size: int = 20, user: dict = Depends(sa)):
    programs_skip, programs_size = table_window(programs_page, programs_size)
    transactions_skip, transactions_size = table_window(transactions_page, transactions_size)
    programs = await (await aggregate_cursor(db.stamp_programs, [
        {"$sort": {"_id": -1}}, {"$skip": programs_skip}, {"$limit": programs_size},
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "s"}},
        {"$addFields": {"store_name": {"$arrayElemAt": ["$s.name", 0]}}}, {"$project": {"s": 0}}])).to_list(programs_size)
    txns = await (await aggregate_cursor(db.stamp_transactions, [
        {"$sort": {"created_at": -1, "_id": -1}}, {"$skip": transactions_skip}, {"$limit": transactions_size},
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "s"}},
        {"$lookup": {"from": "stamp_cards", "localField": "card_id", "foreignField": "_id", "as": "c"}},
        {"$addFields": {"store_name": {"$arrayElemAt": ["$s.name", 0]}, "customer_email": {"$arrayElemAt": ["$c.customer_email", 0]}}},
        {"$project": {"s": 0, "c": 0}}])).to_list(transactions_size)
    return {"programs": ser(programs), "programs_total": await db.stamp_programs.count_documents({}), "transactions_total": await db.stamp_transactions.count_documents({}), "transactions": ser(txns),
            "cards": await db.stamp_cards.count_documents({}),
            "redemptions": await db.reward_redemptions.count_documents({}),
            "pending": await db.stamp_requests.count_documents({"status": "pending"})}


@router.get("/audit")
async def audit_logs(q: str = "", page: int = 1, size: int = 30, user: dict = Depends(sa)):
    f = {"$or": [{"action": {"$regex": q, "$options": "i"}}, {"actor_email": {"$regex": q, "$options": "i"}}]} if q else {}
    skip, size = page_args(page, size)
    items = await db.audit_logs.find(f).sort("created_at", -1).skip(skip).limit(size).to_list(size)
    return {"items": ser(items), "total": await db.audit_logs.count_documents(f)}


class SettingsIn(BaseModel):
    cooldown_months: int = Field(ge=1, le=36)
    default_language: str = Field(default="en", max_length=10)
    platform_name: str = Field(default="Amperaa Review", max_length=60)


@router.get("/settings")
async def get_s(user: dict = Depends(sa)):
    s = await get_settings()
    s.pop("_id", None)
    s["r2_configured"] = all(os.environ.get(k) for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"))
    s["cloudflare_configured"] = cf_ready()
    s["storage_provider"] = "r2" if s["r2_configured"] else None
    return ser(s)


@router.put("/settings")
async def put_s(body: SettingsIn, request: Request, user: dict = Depends(sa)):
    await db.settings.update_one({"_id": "global"}, {"$set": {**body.model_dump(), "updated_at": now()}}, upsert=True)
    await audit(user, "settings.update", "settings", "global", meta=body.model_dump(), request=request)
    return {"ok": True}


@router.post("/stores/{store_id}/owners/{uid}/password")
async def reset_owner_password(store_id: str, uid: str, body: PasswordResetIn, request: Request, user: dict = Depends(sa)):
    sid = oid(store_id)
    if not await db.store_memberships.find_one({"store_id": sid, "user_id": oid(uid)}):
        raise HTTPException(404, "Store administrator not found")
    return await reset_password(db, {"_id": oid(uid), "role": "store_admin"}, body, user, request, sid)
