from review_topic_normalization import normalize_topic
from pymongo import UpdateOne
from mongo_driver import close_client
"""Explicit additive provisioning: python maintenance.py --apply [--seed].

Without --apply this command only prints its plan. Run once before a new schema
release; normal API startup never provisions indexes or modifies application data.
Completed steps are checkpointed; concurrent operators share an expiring lease.
"""
import argparse
import asyncio
import uuid
from datetime import timedelta
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")
from core import db, client, now
from seed import ensure_indexes, seed_all
from store_codes import backfill_store_codes
from review_cooldowns import migrate_cooldowns
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from deployment_config import validate_database_access

VERSION = "performance_v3"


async def normalize_review_tags(database=db):
    writes = []
    async for row in database.review_templates.find({"$expr": {"$ne": [{"$ifNull": ["$tags_source", None]}, "$tags"]}}, {"tags": 1}):
        tags = row.get("tags")
        if not isinstance(tags, list):
            continue
        writes.append(UpdateOne({"_id": row["_id"], "tags": tags}, {"$set": {
            "tags_source": tags, "tags_normalized": sorted({normalize_topic(tag) for tag in tags if normalize_topic(tag)})}}))
        if len(writes) >= 500:
            await database.review_templates.bulk_write(writes, ordered=False)
            writes.clear()
    if writes:
        await database.review_templates.bulk_write(writes, ordered=False)


async def provision(database=db, seed=False):
    await validate_database_access(database)
    owner = uuid.uuid4().hex
    leases = database.maintenance_leases
    try:
        lock = await leases.find_one_and_update({"_id": "provision", "expires_at": {"$lte": now()}},
            {"$set": {"owner": owner, "expires_at": now() + timedelta(minutes=5)}}, upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        raise RuntimeError("Another maintenance process holds the provisioning lease") from None
    if not lock or lock.get("owner") != owner:
        raise RuntimeError("Could not acquire provisioning lease")

    async def renew():
        while True:
            await asyncio.sleep(30)
            result = await leases.update_one({"_id": "provision", "owner": owner},
                {"$set": {"expires_at": now() + timedelta(minutes=5)}})
            if not result.matched_count:
                raise RuntimeError("Maintenance lease lost")

    heartbeat = asyncio.create_task(renew())
    try:
        steps = [("indexes", ensure_indexes), ("store_codes", lambda: backfill_store_codes(database)),
                 ("cooldowns", migrate_cooldowns), ("review_tags", lambda: normalize_review_tags(database))]
        if seed:
            steps.append(("seed", seed_all))
        for name, action in steps:
            key = f"{VERSION}:{name}"
            if await database.migrations.find_one({"_id": key, "complete": True}):
                continue
            task = asyncio.create_task(action())
            done, _ = await asyncio.wait([task, heartbeat], return_when=asyncio.FIRST_COMPLETED)
            if heartbeat in done:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                await heartbeat
            await task
            await database.migrations.update_one({"_id": key}, {"$set": {"complete": True, "completed_at": now()}}, upsert=True)
            print(f"Completed {name}")
    finally:
        heartbeat.cancel()
        await asyncio.gather(heartbeat, return_exceptions=True)
        await leases.update_one({"_id": "provision", "owner": owner}, {"$set": {"expires_at": now()}})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--seed", action="store_true", help="Explicitly enable existing optional seed workflow")
    args = parser.parse_args()
    if args.apply:
        async def execute():
            try:
                await provision(seed=args.seed)
            finally:
                await close_client(client)
        asyncio.run(execute())
    else:
        print("Plan only: ensure existing indexes, backfill missing store codes, migrate owned cooldowns; no records deleted. Pass --apply to execute. Seeding is opt-in.")
