"""Manual synthetic fixture only: python seed_staging.py --apply.

Dry-run by default. Requires the explicit staging target, restricted DB user and
completed additive maintenance. Never copies production records or resets data.
"""
import argparse
import asyncio
import os
from pathlib import Path

from deployment_config import deployment_target, validate_database_access


async def seed(database, password):
    if deployment_target() != "staging":
        raise ValueError("Synthetic staging seed requires DEPLOYMENT_TARGET=staging")
    await validate_database_access(database)
    if len(password) < 16 or len(set(password)) < 10:
        raise ValueError("Provide a strong STAGING_SEED_PASSWORD of at least 16 characters")
    from core import now, hash_password, text_hash, FEATURES, DEFAULT_OWNER_PERMS
    from maintenance import VERSION
    from store_codes import insert_store_with_code
    if not await database.migrations.find_one({"_id": f"{VERSION}:indexes", "complete": True}):
        raise ValueError("Run explicit additive staging maintenance before seeding")
    users = {}
    for role, email in (("super_admin", "staging-super@example.com"), ("store_admin", "staging-owner@example.com"), ("customer", "staging-customer@example.com")):
        await database.users.update_one({"email": email}, {"$setOnInsert": {
            "email": email, "name": "Synthetic " + role, "role": role, "active": True,
            "password_hash": hash_password(password), "token_version": 0, "created_at": now(), "staging_fixture": True}}, upsert=True)
        users[role] = await database.users.find_one({"email": email})
        if not users[role].get("staging_fixture") or users[role]["role"] != role:
            raise ValueError("Refusing to alter an account not owned by the synthetic seed")
    store = await database.stores.find_one({"slug": "staging-cafe"})
    if not store:
        sid = await insert_store_with_code(database, {"name": "Synthetic Staging Cafe", "slug": "staging-cafe", "industry": "cafe",
            "status": "active", "features": {feature: feature not in ("custom_domain", "ai_assist", "google_business") for feature in FEATURES},
            "owner_permissions": dict(DEFAULT_OWNER_PERMS), "default_language": "en", "enabled_languages": ["en"],
            "staging_fixture": True, "created_at": now(), "updated_at": now(), "created_by": users["super_admin"]["_id"]})
        store = await database.stores.find_one({"_id": sid})
    if not store.get("staging_fixture"):
        raise ValueError("Refusing to alter a store not owned by the synthetic seed")
    sid = store["_id"]
    await database.store_memberships.update_one({"store_id": sid, "user_id": users["store_admin"]["_id"]},
        {"$setOnInsert": {"role": "owner", "created_at": now()}}, upsert=True)
    await database.menu_categories.update_one({"store_id": sid, "name": "Synthetic menu"},
        {"$setOnInsert": {"active": True, "sort": 0, "created_at": now()}}, upsert=True)
    category = await database.menu_categories.find_one({"store_id": sid, "name": "Synthetic menu"})
    await database.menu_items.update_one({"store_id": sid, "name": "Synthetic coffee"}, {"$setOnInsert": {
        "category_id": category["_id"], "description": "Test data only", "price": 100, "available": True, "active": True,
        "sort": 0, "service_kind": "menu", "created_at": now()}}, upsert=True)
    for rating in range(1, 6):
        text = f"Synthetic staging review for rating {rating}: staff and service test fixture."
        await database.review_templates.update_one({"hash": text_hash(text)}, {"$setOnInsert": {
            "text": text, "rating": rating, "language": "en", "tags": ["staff"], "tags_source": ["staff"], "tags_normalized": ["staff"],
            "source": "manual", "is_global": False, "store_ids": [sid], "active": True, "created_at": now()}}, upsert=True)
    await database.qr_links.update_one({"code": "STAGEDEMO"}, {"$setOnInsert": {
        "store_id": sid, "label": "Synthetic table 1", "kind": "table", "target": "", "template": "classic", "active": True, "created_at": now()}}, upsert=True)
    from datetime import timedelta
    await database.bookings.update_one({"store_id": sid, "staging_seed_key": "sample-appointment"}, {"$setOnInsert": {
        "service": "Synthetic appointment", "name": "Synthetic Customer", "phone": "0000000000", "notes": "Test data only",
        "preferred_at": now() + timedelta(days=7), "customer_id": users["customer"]["_id"], "status": "requested", "created_at": now()}}, upsert=True)
    return {"users": 3, "stores": 1, "review_templates": 5, "bookings": 1}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not args.apply:
        print("Plan only: create synthetic staging accounts, cafe, menu, reviews, QR and booking; no copies, resets or deletions")
    else:
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).parent / ".env")
        if deployment_target() != "staging":
            raise SystemExit("Synthetic staging seed requires DEPLOYMENT_TARGET=staging")
        from security_policy import validate_security
        validate_security()
        from core import db, client
        from mongo_driver import close_client
        async def execute():
            try:
                await seed(db, os.environ.get("STAGING_SEED_PASSWORD", ""))
                print("Synthetic staging seed complete; existing fixtures preserved; credentials not displayed")
            finally:
                await close_client(client)
        asyncio.run(execute())
