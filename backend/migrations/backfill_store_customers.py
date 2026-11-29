"""Add store contacts to legacy hospitality/loyalty records without changing receipts or billing.
Run explicitly against a backed-up development database first. Safe to rerun.
"""
import asyncio
import os
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import db, now
from seed import ensure_indexes
from pymongo import ReturnDocument


async def backfill():
    await ensure_indexes()
    count = 0
    async for record in db.service_requests.find({"store_customer_id": {"$in": [None]}}):
        sid = record["store_id"]
        cid = record.get("customer_id")
        # No unverified phone/email merging. Old anonymous requests retain independent identities.
        identity = f"account:{cid}" if cid else f"visit:{record['visit_hash']}" if record.get("visit_hash") else f"legacy:{record['_id']}"
        profile = await db.store_customers.find_one_and_update({"store_id": sid, "identity_key": identity},
            {"$setOnInsert": {"name": record.get("name", ""), "phone": (record.get("phone") or ""), "email": record.get("email", ""),
                "normalized_phone": "".join(c for c in (record.get("phone") or "") if c.isdigit()), "normalized_email": record.get("email", "").lower(),
                "customer_id": cid, "source": "legacy", "active": True, "version": 1,
                "created_at": record.get("created_at", now()), "updated_at": record.get("updated_at", now()), "last_activity_at": record.get("created_at", now())}},
            upsert=True, return_document=ReturnDocument.AFTER)
        result = await db.service_requests.update_one({"_id": record["_id"], "store_id": sid, "store_customer_id": {"$in": [None]}}, {"$set": {"store_customer_id": profile["_id"]}})
        count += result.modified_count
    # Preserve established store relationships for account customers who only used loyalty/preferences.
    for collection in ("loyalty_accounts", "stamp_cards", "customer_prefs", "stamp_requests", "bookings"):
        async for relation in db[collection].find({"customer_id": {"$ne": None}, "store_id": {"$ne": None}}):
            account = await db.users.find_one({"_id": relation["customer_id"], "role": "customer"})
            if not account:
                continue
            await db.store_customers.update_one({"store_id": relation["store_id"], "identity_key": f"account:{account['_id']}"},
                {"$setOnInsert": {"customer_id": account["_id"], "name": account.get("name", ""), "phone": (account.get("phone") or ""),
                    "email": account.get("email", ""), "normalized_phone": "".join(c for c in (account.get("phone") or "") if c.isdigit()),
                    "normalized_email": account.get("email", "").lower(), "source": "legacy_account", "active": True, "version": 1,
                    "created_at": account.get("created_at", now()), "updated_at": now()}}, upsert=True)
    print(f"Linked {count} existing service requests. No receipts, statuses, counters or financial values changed.")


if __name__ == "__main__":
    if os.environ.get("CONFIRM_HOSPITALITY_BACKFILL") != "yes":
        raise SystemExit("Set CONFIRM_HOSPITALITY_BACKFILL=yes after selecting and backing up the intended database.")
    asyncio.run(backfill())
