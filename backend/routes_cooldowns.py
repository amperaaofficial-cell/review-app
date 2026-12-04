from mongo_driver import aggregate_cursor
"""Super-admin-only store cooldown management and auditable bulk operations."""
import re
from datetime import timedelta
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from core import db, now, ser, oid, require_roles, aware
from routes_public import template_scope
from review_cooldowns import cooldown_key, cooldown_transaction, status

router = APIRouter(prefix="/api/super/cooldowns", dependencies=[Depends(require_roles("super_admin"))])
sa = require_roles("super_admin")


def status_filter(value, ts):
    if value == "active":
        return {"cooldown_status": "active", "cooldown_expires_at": {"$gt": ts}}
    if value == "expired":
        return {"cooldown_status": "active", "cooldown_expires_at": {"$lte": ts}}
    if value == "cleared":
        return {"cooldown_status": "cleared"}
    return {}


@router.get("")
async def records(store_id: Optional[str] = None, q: str = Query("", max_length=120),
                  rating: Optional[int] = Query(None, ge=1, le=5),
                  cooldown_status: Literal["", "active", "expired", "cleared"] = "",
                  page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100),
                  sort: Literal["store_name", "rating", "cooldown_started_at", "cooldown_expires_at", "cooldown_status"] = "cooldown_expires_at",
                  direction: Literal["asc", "desc"] = "desc"):
    match = status_filter(cooldown_status, now())
    if store_id:
        match["store_id"] = oid(store_id)
    pipe = [{"$match": match},
        {"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "s"}},
        {"$lookup": {"from": "review_templates", "localField": "review_template_id", "foreignField": "_id", "as": "t"}},
        {"$set": {"store_name": {"$arrayElemAt": ["$s.name", 0]}, "text": {"$arrayElemAt": ["$t.text", 0]},
                  "rating": {"$arrayElemAt": ["$t.rating", 0]}, "tags": {"$arrayElemAt": ["$t.tags", 0]}}}]
    filters = {}
    if rating:
        filters["rating"] = rating
    if q:
        regex = {"$regex": re.escape(q), "$options": "i"}
        filters["$or"] = [{"store_name": regex}, {"text": regex}]
        try:
            filters["$or"].append({"review_template_id": oid(q)})
        except HTTPException:
            pass
    pipe += [{"$match": filters}, {"$sort": {sort: 1 if direction == "asc" else -1, "_id": 1}},
             {"$project": {"s": 0, "t": 0}},
             {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": (page-1)*size}, {"$limit": size}]}}]
    result = (await (await aggregate_cursor(db.review_cooldowns, pipe)).to_list(1))[0]
    for item in result["items"]:
        item["cooldown_status"] = status(item)
        item["remaining_seconds"] = max(0, int((aware(item["cooldown_expires_at"]) - now()).total_seconds())) if item["cooldown_status"] == "active" else 0
    return {"items": ser(result["items"]), "total": result["total"][0]["n"] if result["total"] else 0}


@router.get("/stores/{store_id}/templates")
async def store_templates(store_id: str, page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100), q: str = Query("", max_length=120),
                          availability: Literal["", "available", "blocked"] = ""):
    from review_cooldowns import cooldown_lookup
    store = await db.stores.find_one({"_id": oid(store_id)})
    if not store:
        raise HTTPException(404, "Store not found")
    pipe = [{"$match": {"active": True, **template_scope(store), "text": {"$regex": re.escape(q), "$options": "i"}}},
            cooldown_lookup(store["_id"]), {"$set": {"blocked": {"$gt": [{"$ifNull": [{"$arrayElemAt": ["$u.cooldown_expires_at", 0]}, now()]}, now()]}}}]
    if availability:
        pipe.append({"$match": {"blocked": availability == "blocked"}})
    pipe += [{"$sort": {"_id": 1}}, {"$project": {"text": 1, "rating": 1, "tags": 1, "blocked": 1}},
             {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": (page-1)*size}, {"$limit": size}]}}]
    r = (await (await aggregate_cursor(db.review_templates, pipe)).to_list(1))[0]
    return {"items": ser(r["items"]), "total": r["total"][0]["n"] if r["total"] else 0}


class OperationIn(BaseModel):
    action: Literal["apply", "remove"]
    scope: Literal["single", "bulk", "store-wide", "global"] = "bulk"
    record_ids: list[str] = Field(default_factory=list, max_length=1000)
    store_ids: list[str] = Field(default_factory=list, max_length=100)
    template_ids: list[str] = Field(default_factory=list, max_length=1000)
    days: int = Field(default=180, ge=1, le=1098)


async def resolve_targets(body):
    stores = list({oid(i) for i in body.store_ids})
    templates = list({oid(i) for i in body.template_ids})
    if stores and await db.stores.count_documents({"_id": {"$in": stores}}) != len(stores):
        raise HTTPException(422, "Invalid store IDs")
    if templates and await db.review_templates.count_documents({"_id": {"$in": templates}}) != len(templates):
        raise HTTPException(422, "Invalid template IDs")
    if body.scope == "global":
        if body.action != "remove" or stores or templates or body.record_ids:
            raise HTTPException(422, "Global scope only supports clearing all active cooldowns")
        query = status_filter("active", now())
    elif body.record_ids:
        if body.action != "remove" or stores or templates:
            raise HTTPException(422, "Record selection cannot be mixed with store/template selection")
        query = {"_id": {"$in": list(set(body.record_ids))}}
        if await db.review_cooldowns.count_documents(query) != len(set(body.record_ids)):
            raise HTTPException(422, "Invalid cooldown record IDs")
        query.update(status_filter("active", now()))
    elif stores:
        query = {"store_id": {"$in": stores}, **status_filter("active", now())}
        if templates:
            query["review_template_id"] = {"$in": templates}
        elif body.scope != "store-wide" or body.action != "remove":
            raise HTTPException(422, "Select templates or use store-wide removal")
    else:
        raise HTTPException(422, "Select cooldown records or stores and templates")
    if body.action == "apply":
        if not stores or not templates or len(stores)*len(templates) > 10000:
            raise HTTPException(422, "Select at most 10,000 store/template pairs")
        targets = []
        for sid in stores:
            store = await db.stores.find_one({"_id": sid})
            eligible = await db.review_templates.count_documents({"_id": {"$in": templates}, "active": True, **template_scope(store)})
            if eligible != len(templates):
                raise HTTPException(422, f"Some templates are unavailable to store {sid}")
            for tid in templates:
                previous = await db.review_cooldowns.find_one({"_id": cooldown_key(sid, tid)})
                targets.append({"store_id": sid, "review_template_id": tid, "previous": previous})
        return targets
    rows = await db.review_cooldowns.find(query).to_list(None)
    return [{"store_id": r["store_id"], "review_template_id": r["review_template_id"], "previous": r} for r in rows]


@router.post("/operations/preview")
async def preview_operation(body: OperationIn, user: dict = Depends(sa)):
    targets = await resolve_targets(body)
    ts = now()
    store_scope = sorted({str(t["store_id"]) for t in targets})
    op = {"actor_id": user["_id"], "actor_name": user.get("name") or user.get("email"),
          "action": body.action, "action_type": body.scope, "store_scope": store_scope,
          "template_ids": [oid(i) for i in set(body.template_ids)], "target_count": len(targets),
          "days": body.days, "created_at": ts, "expires_at": ts + timedelta(minutes=10), "status": "building"}
    result = await db.cooldown_operations.insert_one(op)
    # Separate snapshots avoid MongoDB's 16 MiB document limit on platform-wide clears.
    for offset in range(0, len(targets), 500):
        await db.cooldown_operation_targets.insert_many([
            {**target, "operation_id": result.inserted_id} for target in targets[offset:offset+500]])
    await db.cooldown_operations.update_one({"_id": result.inserted_id}, {"$set": {"status": "pending"}})
    return {"ok": True, "operation_id": str(result.inserted_id), "affected": len(targets), "store_scope": store_scope}


class ConfirmIn(BaseModel):
    confirmed: Literal[True]


async def update_target(op, target, user, opts):
    sid, tid, old = target["store_id"], target["review_template_id"], target["previous"]
    key, ts = cooldown_key(sid, tid), now()
    query = {"_id": key, "updated_at": old.get("updated_at"), "revision": old.get("revision")} if old else {
        "_id": key, "updated_at": {"$exists": False}}
    new_status = "active" if op["action"] == "apply" else "cleared"
    change = {"cooldown_status": new_status, "updated_at": ts}
    if op["action"] == "apply":
        change.update(store_id=sid, review_template_id=tid, cooldown_started_at=ts,
                      cooldown_expires_at=ts + timedelta(days=op["days"]))
    log = {"operation_id": op["_id"], "admin_id": user["_id"], "admin_name": op["actor_name"],
           "action": op["action"], "action_type": op["action_type"], "store_id": sid,
           "review_template_ids": [tid], "previous_status": status(old), "new_status": new_status,
           "previous_cooldown": old, "created_at": ts, "outcome": "pending"}
    audit_id = (await db.cooldown_audit_logs.insert_one(log, **opts)).inserted_id
    try:
        update = {"$set": change, "$inc": {"revision": 1}}
        if not old:
            update["$setOnInsert"] = {"created_at": ts}
        result = await db.review_cooldowns.update_one(query, update, upsert=old is None, **opts)
        changed = bool(result.matched_count or result.upserted_id)
    except DuplicateKeyError:
        if opts:
            raise
        changed = False
    await db.cooldown_audit_logs.update_one({"_id": audit_id}, {"$set": {
        "outcome": "applied" if changed else "conflict"}}, **opts)
    return changed


@router.post("/operations/{operation_id}/confirm")
async def confirm_operation(operation_id: str, body: ConfirmIn, user: dict = Depends(sa)):
    op = await db.cooldown_operations.find_one_and_update(
        {"_id": oid(operation_id), "actor_id": user["_id"], "status": "pending", "expires_at": {"$gt": now()}},
        {"$set": {"status": "running"}}, return_document=ReturnDocument.AFTER)
    if not op:
        raise HTTPException(409, "Confirmation expired or operation already executed. Preview again.")
    affected, skipped = 0, 0
    try:
        if op["action"] == "apply":
            for store_id in op["store_scope"]:
                store = await db.stores.find_one({"_id": oid(store_id)})
                tids = op["template_ids"]
                if not store or await db.review_templates.count_documents({"_id": {"$in": tids}, "active": True, **template_scope(store)}) != len(tids):
                    raise ValueError("Store/template permissions changed since preview")
        cursor = db.cooldown_operation_targets.find({"operation_id": op["_id"]}).sort("_id", 1)
        while True:
            batch = await cursor.to_list(25)
            if not batch:
                break
            changed = 0
            # Bounded transactions prevent platform-wide actions exceeding transaction lifetimes.
            async with cooldown_transaction() as opts:
                for target in batch:
                    changed += await update_target(op, target, user, opts)
            affected += changed
            skipped += len(batch) - changed
            await db.cooldown_operations.update_one({"_id": op["_id"]}, {"$set": {"affected": affected, "skipped": skipped}})
        await db.cooldown_operations.update_one({"_id": op["_id"]}, {"$set": {"status": "complete"}})
    except Exception:
        await db.cooldown_operations.update_one({"_id": op["_id"]}, {"$set": {"status": "failed", "affected_before_failure": affected}})
        raise HTTPException(409, "Operation interrupted. Inspect audit history and refresh before retrying.")
    return {"ok": True, "affected": affected, "skipped": skipped, "store_scope": op["store_scope"],
            "message": f"Updated {affected} cooldowns; {skipped} changed since preview and were skipped."}


@router.get("/audit")
async def audit_history(store_id: Optional[str] = None, page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100)):
    query = {"store_id": oid(store_id)} if store_id else {}
    rows = await db.cooldown_audit_logs.find(query).sort("created_at", -1).skip((page-1)*size).limit(size).to_list(size)
    return {"items": ser(rows), "total": await db.cooldown_audit_logs.count_documents(query)}
