"""Store-owned cooldowns. Legacy usage and copy events are retained as history."""
from contextlib import asynccontextmanager
from fastapi import HTTPException
from pymongo import ReturnDocument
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
                     {"$sort": {"cooldown_expires_at": -1}}], "as": "u"}}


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
        async with await client.start_session() as session:
            async with session.start_transaction():
                yield {"session": session}
    else:
        yield {}


async def migrate_cooldowns():
    """Idempotent insert-only migration, gated before requests are accepted.

    Copy events establish historical ownership. Legacy aggregate usage is assigned
    only to its last_store_id/last_template_id. Unknown ownership is reported and
    retained, never broadcast to all stores. Existing new records always win.
    """
    await db.review_cooldowns.create_index([("store_id", 1), ("review_template_id", 1)], unique=True)
    await db.review_cooldowns.create_index([("store_id", 1), ("cooldown_status", 1), ("cooldown_expires_at", 1)])
    await db.review_cooldowns.create_index([("cooldown_status", 1), ("cooldown_expires_at", 1)])
    await db.cooldown_audit_logs.create_index([("created_at", -1)])
    await db.cooldown_audit_logs.create_index([("store_id", 1), ("created_at", -1)])
    await db.cooldown_operation_targets.create_index([("operation_id", 1), ("_id", 1)])
    await db.cooldown_operations.create_index([("actor_id", 1), ("status", 1), ("expires_at", 1)])
    if await db.migrations.find_one({"_id": "store_cooldowns_v1", "complete": True}):
        return
    migrated, unresolved = 0, 0

    async def preserve(source, sid, tid, started, expiry, identity):
        nonlocal migrated, unresolved
        store = await db.stores.find_one({"_id": sid}) if sid else None
        template = await db.review_templates.find_one({"_id": tid}) if tid else None
        if not store or not template or not started or not expiry:
            unresolved += 1
            await db.cooldown_migration_issues.update_one({"_id": identity}, {"$setOnInsert": {
                "source": source, "store_id": sid, "review_template_id": tid,
                "reason": "Missing or unverifiable ownership, template, or timestamps", "created_at": now()}}, upsert=True)
            return
        result = await db.review_cooldowns.update_one({"_id": cooldown_key(sid, tid)}, {"$setOnInsert": {
            "store_id": sid, "review_template_id": tid, "cooldown_started_at": started,
            "cooldown_expires_at": expiry, "cooldown_status": "active", "created_at": started,
            "updated_at": started, "uses": await db.review_usage_events.count_documents({"store_id": sid, "template_id": tid}), "migration_source": source}}, upsert=True)
        migrated += bool(result.upserted_id)

    # Newest per-store/template event wins. Streaming keeps memory bounded.
    async for event in db.review_usage_events.find({}).sort("copied_at", -1):
        await preserve("review_usage_events", event.get("store_id"), event.get("template_id"),
                       event.get("copied_at"), event.get("next_eligible_at"), f"event:{event['_id']}")
    async for usage in db.review_usage.find({}).sort("next_eligible_at", -1):
        await preserve("review_usage", usage.get("last_store_id"), usage.get("last_template_id"),
                       usage.get("last_used_at"), usage.get("next_eligible_at"), f"usage:{usage['_id']}")
    await db.migrations.update_one({"_id": "store_cooldowns_v1"}, {"$set": {
        "complete": True, "migrated": migrated, "unresolved": unresolved, "completed_at": now()}}, upsert=True)
