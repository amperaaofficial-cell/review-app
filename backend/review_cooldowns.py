from mongo_driver import database_session, transaction_context
from mongo_driver import aggregate_cursor
"""Store-owned cooldowns. Legacy usage and copy events are retained as history."""
import asyncio
from contextlib import asynccontextmanager
from fastapi import HTTPException
from pymongo import ReturnDocument, UpdateOne
from pymongo.errors import DuplicateKeyError
from core import db, client, now, aware, ser


def cooldown_key(store_id, template_id):
    return f"{store_id}:{template_id}"


_ALL_STORES = object()


def cooldown_lookup(store_id=_ALL_STORES, active_only=True):
    terms = [{"$eq": ["$review_template_id", "$$tid"]}]
    if store_id is not _ALL_STORES:
        terms.append({"$eq": ["$store_id", store_id]})
    match = {"$expr": {"$and": terms}}
    if active_only:
        match["cooldown_status"] = "active"
    return {"$lookup": {"from": "review_cooldowns", "let": {"tid": "$_id"},
        "pipeline": [{"$match": match},
                     {"$sort": {"cooldown_expires_at": -1}},
                     *([{"$limit": 1}] if store_id is not _ALL_STORES else [])], "as": "u"}}


def status(record, ts=None):
    if not record:
        return "available"
    if record.get("cooldown_status") != "active":
        return record.get("cooldown_status", "available")
    return "active" if aware(record["cooldown_expires_at"]) > (ts or now()) else "expired"


async def claim_cooldown(store_id, template_id, ts, expiry):
    key = cooldown_key(store_id, template_id)
    try:
        return await db.review_cooldowns.find_one_and_update(
            {"_id": key, "$or": [{"cooldown_status": {"$ne": "active"}},
                                  {"cooldown_expires_at": {"$lte": ts}}]},
            {"$set": {"store_id": store_id, "review_template_id": template_id,
                      "cooldown_started_at": ts, "cooldown_expires_at": expiry,
                      "cooldown_status": "active", "updated_at": ts},
             "$setOnInsert": {"created_at": ts}, "$inc": {"uses": 1, "revision": 1}},
            upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        existing = await db.review_cooldowns.find_one({"_id": key})
        raise HTTPException(409, {"message": "Another customer just used this suggestion. Please pick another one.",
                                  "next_eligible_at": ser(existing["cooldown_expires_at"]) if existing else None})


@asynccontextmanager
async def cooldown_transaction():
    # Standalone MongoDB cannot use transactions. Each record update stays atomic;
    # audit intents are persisted before writes so interrupted operations remain visible.
    hello = await db.command("hello")
    if hello.get("setName") or hello.get("msg") == "isdbgrid":
        async with await database_session(client) as session:
            async with await transaction_context(session):
                yield {"session": session}
    else:
        yield {}


async def migrate_cooldowns():
    """Insert-only ownership migration with batched I/O for serverless startup.

    New records always win. Historical records with unverifiable ownership are
    retained as issues, never assigned to every store. Completed runs are a
    single marker read rather than repeated index/provisioning requests.
    """
    marker = await db.migrations.find_one({"_id": "store_cooldowns_v1"})
    if not marker or marker.get("index_version") != 2:
        await asyncio.gather(
            db.review_cooldowns.create_index([("store_id", 1), ("review_template_id", 1)], unique=True),
            db.review_cooldowns.create_index([("store_id", 1), ("cooldown_status", 1), ("cooldown_expires_at", 1)]),
            db.review_cooldowns.create_index([("cooldown_status", 1), ("cooldown_expires_at", 1)]),
            db.cooldown_audit_logs.create_index([("created_at", -1)]),
            db.cooldown_audit_logs.create_index([("store_id", 1), ("created_at", -1)]),
            db.cooldown_operation_targets.create_index([("operation_id", 1), ("_id", 1)]),
            db.cooldown_operations.create_index([("actor_id", 1), ("status", 1), ("expires_at", 1)]))
        await db.migrations.update_one({"_id": "store_cooldowns_v1"}, {"$set": {"index_version": 2}}, upsert=True)
    if marker and marker.get("complete"):
        return
    stores, templates, existing = await asyncio.gather(
        db.stores.find({}, {"_id": 1}).to_list(None),
        db.review_templates.find({}, {"_id": 1}).to_list(None),
        db.review_cooldowns.find({}, {"_id": 1}).to_list(None))
    store_ids, template_ids = {s["_id"] for s in stores}, {t["_id"] for t in templates}
    seen = {r["_id"] for r in existing}
    writes, issues = [], []
    migrated, unresolved = 0, 0

    async def flush():
        nonlocal migrated
        if writes:
            result = await db.review_cooldowns.bulk_write(writes, ordered=False)
            migrated += result.upserted_count
            writes.clear()
        if issues:
            await db.cooldown_migration_issues.bulk_write(issues, ordered=False)
            issues.clear()

    async def preserve(source, sid, tid, started, expiry, identity, uses):
        nonlocal unresolved
        if sid not in store_ids or tid not in template_ids or not started or not expiry:
            unresolved += 1
            issues.append(UpdateOne({"_id": identity}, {"$setOnInsert": {
                "source": source, "store_id": sid, "review_template_id": tid,
                "reason": "Missing or unverifiable ownership, template, or timestamps", "created_at": now()}}, upsert=True))
        else:
            key = cooldown_key(sid, tid)
            if key not in seen:
                seen.add(key)
                writes.append(UpdateOne({"_id": key}, {"$setOnInsert": {
                    "store_id": sid, "review_template_id": tid, "cooldown_started_at": started,
                    "cooldown_expires_at": expiry, "cooldown_status": "active", "created_at": started,
                    "updated_at": started, "uses": uses, "migration_source": source}}, upsert=True))
        if len(writes) + len(issues) >= 500:
            await flush()

    # Group once instead of querying store/template/count for every historical event.
    groups = (await aggregate_cursor(db.review_usage_events, [
        {"$sort": {"copied_at": -1}},
        {"$group": {"_id": {"store_id": "$store_id", "template_id": "$template_id"},
                     "event": {"$first": "$$ROOT"}, "uses": {"$sum": 1}}}]))
    async for group in groups:
        event = group["event"]
        await preserve("review_usage_events", event.get("store_id"), event.get("template_id"),
                       event.get("copied_at"), event.get("next_eligible_at"), f"event:{event['_id']}", group["uses"])
    async for usage in db.review_usage.find({}).sort("next_eligible_at", -1):
        await preserve("review_usage", usage.get("last_store_id"), usage.get("last_template_id"),
                       usage.get("last_used_at"), usage.get("next_eligible_at"), f"usage:{usage['_id']}", 1)
    await flush()
    await db.migrations.update_one({"_id": "store_cooldowns_v1"}, {"$set": {
        "complete": True, "migrated": migrated, "unresolved": unresolved, "completed_at": now()}}, upsert=True)
