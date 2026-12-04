"""Prepare, back up and (only on a separate explicit invocation) replace tenant data.

Preparation and backup are read-only against MongoDB. Passwords enter via stdin,
never source or command-line arguments. Local payloads are protected by Windows
DPAPI for the current Windows user. No destructive operation runs by default.
"""
import argparse
import asyncio
import ctypes
import gzip
import hashlib
import json
import os
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from bson import ObjectId, json_util
from dotenv import dotenv_values
from pymongo import MongoClient
import requests

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))
from fresh_start_profiles import build_collections

PROFILE = "three-stores-20261130"
LOCAL = ROOT / ".local-migrations" / PROFILE
BACKUPS = ROOT / ".local-backups"
MINIMUM_REVIEWS = 1000


def utcnow():
    return datetime.now(timezone.utc)


def config():
    if os.environ.get("RENDER") == "true" or os.environ.get("DEPLOYMENT_TARGET") == "staging":
        raise ValueError("Legacy production migration tools are disabled on staging; use explicit additive staging maintenance")
    values = dotenv_values(BACKEND / ".env")
    for key in ("MONGO_URL", "DB_NAME", "SUPER_ADMIN_EMAIL", "SUPER_ADMIN_PASSWORD"):
        if not values.get(key):
            raise ValueError("Required database or super-admin configuration is missing")
    return values


def target_fingerprint(values):
    target = urlsplit(values["MONGO_URL"]).hostname + "/" + values["DB_NAME"]
    return hashlib.sha256(target.encode()).hexdigest()[:16]


def protect(data, decrypt=False):
    """Protect credentials/PII at rest without placing a backup key in Git."""
    if os.name != "nt":
        raise RuntimeError("This operator package uses Windows DPAPI; run it as the preparing Windows user")

    class Blob(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("data", ctypes.POINTER(ctypes.c_ubyte))]

    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    destination = Blob()
    crypt = ctypes.windll.crypt32
    function = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                         ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(Blob)]
    function.restype = ctypes.c_int
    if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(destination)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(destination.data, destination.length)
    finally:
        free = ctypes.windll.kernel32.LocalFree
        free.argtypes = [ctypes.c_void_p]
        free.restype = ctypes.c_void_p
        free(ctypes.cast(destination.data, ctypes.c_void_p))


def save_protected(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json_util.dumps(payload, json_options=json_util.CANONICAL_JSON_OPTIONS).encode()
    path.write_bytes(protect(gzip.compress(raw)))
    if load_protected(path) != payload:
        # BSON datetimes may round microseconds; compare canonical bytes instead.
        loaded = json_util.dumps(load_protected(path), json_options=json_util.CANONICAL_JSON_OPTIONS).encode()
        original = json_util.dumps(json_util.loads(raw), json_options=json_util.CANONICAL_JSON_OPTIONS).encode()
        if loaded != original:
            raise RuntimeError("Protected artifact verification failed")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_protected(path):
    return json_util.loads(gzip.decompress(protect(Path(path).read_bytes(), decrypt=True)))


def configured_admin(database, values):
    admin = database.users.find_one({"email": values["SUPER_ADMIN_EMAIL"].strip().lower()})
    if not admin or admin.get("role") != "super_admin" or admin.get("active") is False:
        raise ValueError("The configured active super-admin account was not found")
    if not PasswordHasher().verify(admin["password_hash"], values["SUPER_ADMIN_PASSWORD"]):
        raise ValueError("The configured super-admin password does not match")
    return admin


def verify_plan(plan):
    collections = plan["collections"]
    stores = collections["stores"]
    if len(stores) != 3 or {s["store_code"] for s in stores} != {1001, 1002, 1003}:
        raise ValueError("The plan must contain exactly three stores with codes 1001–1003")
    if len({s["slug"] for s in stores}) != 3:
        raise ValueError("Store slugs must be unique")
    store_ids = {s["_id"] for s in stores}
    user_ids = {u["_id"] for u in collections["users"]} | {plan["admin_id"]}
    if len(collections["users"]) != 7 or any(u.get("role") == "super_admin" for u in collections["users"]):
        raise ValueError("Only the existing super admin may remain; seven new accounts are expected")
    if len({u["email"] for u in collections["users"]}) != 7:
        raise ValueError("Account emails must be unique")
    if any(u["_id"] == plan["admin_id"] for u in collections["users"]):
        raise ValueError("The preserved super admin must never be inserted or replaced")
    for store in stores:
        if store["features"].get("room_bookings") or store["features"].get("bookings"):
            raise ValueError("Hotel and appointment booking modules are excluded from this reset")
        topics = [t for t in collections["review_topics"] if t["store_ids"] == [store["_id"]]]
        if len(topics) != 5 or len({t["key"] for t in topics}) != 5:
            raise ValueError("Each store must have exactly five review topics")
        if any(t["ratings"] != [1, 2, 3, 4, 5] for t in topics):
            raise ValueError("All five topics must be available for all star ratings")
    for name, documents in collections.items():
        ids = [d["_id"] for d in documents]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate document IDs in " + name)
        for document in documents:
            if document.get("store_id") is not None and document["store_id"] not in store_ids:
                raise ValueError("Unknown store reference in " + name)
            if name == "store_memberships" and document["user_id"] not in user_ids:
                raise ValueError("Unknown member account")
            if name == "menu_items" and document.get("service_kind") == "room":
                raise ValueError("Room inventory is excluded")
    catalogs = {d["_id"]: d for d in collections["catalogs"]}
    categories = {d["_id"]: d for d in collections["menu_categories"]}
    for item in collections["menu_items"]:
        if catalogs[item["catalog_id"]]["store_id"] != item["store_id"] or categories[item["category_id"]]["store_id"] != item["store_id"]:
            raise ValueError("Catalog/category tenant mismatch")
        if categories[item["category_id"]]["catalog_id"] != item["catalog_id"]:
            raise ValueError("Item category does not belong to its catalog")
    if len({q["code"] for q in collections.get("qr_links", [])}) != len(collections.get("qr_links", [])):
        raise ValueError("QR codes must be unique")
    for sid in store_ids:
        assets = [a for a in plan["assets"] if a["store_id"] == sid]
        if len({a["sha256"] for a in assets}) != len(assets):
            raise ValueError("A store repeats the same image content")
    cafe = next(s for s in stores if s["industry"] == "cafe")
    staff = [m for m in collections["store_memberships"] if m["store_id"] == cafe["_id"] and m["role"] == "staff"]
    if len(staff) != 2 or not all(m["service_permissions"].get("orders") for m in staff):
        raise ValueError("The cafe needs its two authorized order staff")
    return True


def import_reviews(plan, path):
    """Import authorized original Google feedback into the Google review screen."""
    stores = {store["slug"]: store for store in plan["collections"]["stores"]}
    topics = {store["_id"]: {t["key"] for t in plan["collections"]["review_topics"] if t["store_ids"] == [store["_id"]]} for store in stores.values()}
    rows, seen_ids, seen_texts = [], set(), set()
    stars = {1: "ONE", 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE"}
    for number, line in enumerate(Path(path).read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        record = json.loads(line)
        store = stores.get(record.get("store_slug"))
        if store is None or type(record.get("rating")) is not int or record["rating"] not in stars:
            raise ValueError(f"Review line {number}: unknown store or invalid original rating")
        text = record.get("text", "")
        reviewer, source = record.get("reviewer", ""), record.get("source_url", "")
        review_id = record.get("review_id", "")
        tags = record.get("tags", [])
        if not isinstance(text, str) or not 5 <= len(text.strip()) <= 4000 or not reviewer or not review_id:
            raise ValueError(f"Review line {number}: original text, author and source review ID are required")
        if urlsplit(source).scheme != "https" or not urlsplit(source).hostname:
            raise ValueError(f"Review line {number}: an HTTPS source link is required")
        if urlsplit(source).hostname not in {"google.com", "www.google.com", "maps.google.com", "business.google.com", "mybusiness.googleapis.com"}:
            raise ValueError(f"Review line {number}: only original Google feedback belongs in the Google review screen")
        if not tags or not set(tags).issubset(topics[store["_id"]]):
            raise ValueError(f"Review line {number}: tags must use this store's five topic keys")
        identity = (store["_id"], review_id)
        text_key = (store["_id"], " ".join(text.casefold().split()))
        if identity in seen_ids or text_key in seen_texts:
            raise ValueError(f"Review line {number}: duplicated source review or text; do not pad the library")
        seen_ids.add(identity)
        seen_texts.add(text_key)
        published = datetime.fromisoformat(record["published_at"].replace("Z", "+00:00"))
        if published.tzinfo is None:
            raise ValueError(f"Review line {number}: published_at must include its timezone")
        rows.append({"_id": ObjectId(), "store_id": store["_id"], "review_id": review_id, "reviewer": reviewer,
                     "star_rating": stars[record["rating"]], "rating": record["rating"], "comment": text,
                     "create_time": published.isoformat(), "update_time": published.isoformat(), "source_url": source,
                     "source": record.get("source", "business_supplied_export"), "tags": tags, "synced_at": utcnow()})
    if not rows:
        raise ValueError("No genuine review records were supplied")
    plan["collections"]["gbp_reviews"] = rows
    return plan


def summary(plan):
    counts = {name: len(rows) for name, rows in plan["collections"].items()}
    ratings = {}
    for store in plan["collections"]["stores"]:
        rows = [r for r in plan["collections"].get("gbp_reviews", []) if r["store_id"] == store["_id"]]
        ratings[store["slug"]] = dict(Counter(r["rating"] for r in rows))
    return {"profile": PROFILE, "target_fingerprint": plan["target_fingerprint"], "prepared_at": plan["prepared_at"].isoformat(),
            "status": "prepared_only_production_reset_not_authorized", "collections": counts,
            "stores": [{"name": s["name"], "slug": s["slug"], "code": s["store_code"], "primary_color": s["primary_color"],
                        "catalog_items": sum(i["store_id"] == s["_id"] for i in plan["collections"]["menu_items"]),
                        "topics": [t["key"] for t in plan["collections"]["review_topics"] if t["store_ids"] == [s["_id"]]]}
                       for s in plan["collections"]["stores"]],
            "review_counts_by_rating": ratings, "review_status": "genuine_review_dataset_ready" if all(sum(v.values()) >= MINIMUM_REVIEWS for v in ratings.values()) else "awaiting_authorized_genuine_review_data",
            "minimum_genuine_reviews_requested_per_store": MINIMUM_REVIEWS,
            "notes": ["No generated testimonials or fabricated customer activity.", "Existing super-admin ID and password hash are preserved.",
                      "Passwords are stored only as hashes inside a DPAPI-protected local payload.",
                      "Public business profiles/catalogs do not establish ownership of third-party businesses.",
                      "Actual reviews belong in gbp_reviews; they are not converted into repostable review templates."]}


def prepare(database, values, passwords):
    admin = configured_admin(database, values)
    collections, assets, references = build_collections(admin, passwords)
    plan = {"profile": PROFILE, "prepared_at": utcnow(), "target_fingerprint": target_fingerprint(values),
            "admin_id": admin["_id"], "admin_password_hash": admin["password_hash"],
            "collections": collections, "assets": assets, "references": references}
    verify_plan(plan)
    LOCAL.mkdir(parents=True, exist_ok=True)
    save_protected(LOCAL / "plan.json.gz.dpapi", plan)
    report = summary(plan)
    (LOCAL / "summary.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    (LOCAL / "sources.json").write_text(json.dumps(references, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=True))


def verify_application_contracts(plan):
    """Validate local data against the actual app models; never access MongoDB."""
    os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
    os.environ.setdefault("DB_NAME", "offline_migration_validation")
    from routes_store import StoreIn, CategoryIn, ItemIn, ProgramIn
    from routes_v3_store import CatalogIn, QrIn
    from ordering_policy import service_flags
    from qr_routing import qr_path
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, patch
    import routes_hospitality
    collections = plan["collections"]
    for name, model in [("stores", StoreIn), ("catalogs", CatalogIn), ("menu_categories", CategoryIn),
                        ("menu_items", ItemIn), ("qr_links", QrIn), ("stamp_programs", ProgramIn)]:
        for row in collections.get(name, []):
            data = dict(row)
            for key in ("category_id", "catalog_id", "parent_id"):
                if data.get(key) is not None:
                    data[key] = str(data[key])
            model.model_validate(data)
    for store in collections["stores"]:
        availability = service_flags(store)
        if availability["room"] or availability["order"] != (store["industry"] == "cafe"):
            raise ValueError("Unexpected room/order availability")
        for qr in collections["qr_links"]:
            if qr["store_id"] == store["_id"] and not qr_path(qr, store["slug"]).startswith("/s/" + store["slug"]):
                raise ValueError("QR destination points to another store")
    for asset in plan["assets"]:
        path = Path(asset["local_file"])
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != asset["sha256"]:
            raise ValueError("A verified image is missing or changed")
    cafe = next(s for s in collections["stores"] if s["industry"] == "cafe")
    meals = [item for item in collections["menu_items"] if item["store_id"] == cafe["_id"]]

    async def verify_prices():
        for item in meals:
            memory_db = SimpleNamespace(menu_items=SimpleNamespace(find_one=AsyncMock(return_value=item)),
                                        catalogs=SimpleNamespace(find_one=AsyncMock(return_value={"active": True})))
            body = routes_hospitality.ServiceIn(kind="order", request_key="verify-only-order-0001", name="Validation", phone="1234567890",
                                               items=[{"item_id": str(item["_id"]), "quantity": 2}])
            with patch.object(routes_hospitality, "db", memory_db):
                lines, total, _ = await routes_hospitality.price_lines(cafe, body)
            if total != round(item["price"] * 2, 2) or lines[0]["image_url"] != item["image_url"]:
                raise ValueError("Prepared dish pricing/image validation failed")
    asyncio.run(verify_prices())
    return {"application_models": "passed", "room_bookings": "disabled", "cafe_ordering": "enabled",
            "cafe_items_priced_in_memory": len(meals), "images_verified": len(plan["assets"])}


def backup(database, values, *, original_settings=None):
    """Read a consistent snapshot; never change collection contents or indexes."""
    names = sorted(n for n in database.list_collection_names() if not n.startswith("system."))
    payload = {"profile": PROFILE, "created_at": utcnow(), "target_fingerprint": target_fingerprint(values), "collections": {}, "indexes": {}}
    with database.client.start_session(snapshot=True) as session:
        for name in names:
            payload["collections"][name] = list(database[name].find({}, session=session))
            payload["indexes"][name] = list(database[name].list_indexes())
    if original_settings is not None:
        payload["collections"]["settings"] = [original_settings if row["_id"] == "global" else row for row in payload["collections"].get("settings", [])]
    stamp = utcnow().strftime("%Y%m%dT%H%M%SZ")
    path = BACKUPS / ("production-" + stamp + ".json.gz.dpapi")
    digest = save_protected(path, payload)
    manifest = {"target_fingerprint": payload["target_fingerprint"], "created_at": payload["created_at"].isoformat(),
                "file": path.name, "sha256": digest, "consistent_snapshot": True,
                "collections": {name: len(rows) for name, rows in payload["collections"].items()}}
    path.with_suffix(".manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"backup": str(path), "verified": True, **manifest}, indent=2))
    return path


def validate_database(database, plan):
    admin = database.users.find_one({"_id": plan["admin_id"]})
    if not admin or admin["password_hash"] != plan["admin_password_hash"] or admin["role"] != "super_admin":
        raise ValueError("Preserved super-admin verification failed")
    for name, rows in plan["collections"].items():
        expected = len(rows) + (1 if name == "users" else 0)
        if database[name].count_documents({}) != expected:
            raise ValueError("Unexpected record count in " + name)
    for name in database.list_collection_names():
        if name not in plan["collections"] and name != "settings" and not name.startswith("system.") and database[name].count_documents({}):
            raise ValueError("Old data remains in " + name)
    return True


def restore(database, payload, admin_id):
    """Restore documents under the maintenance fence; retain existing indexes."""
    names = set(database.list_collection_names()) | set(payload["collections"])
    for name in sorted(names):
        if name.startswith("system.") or name == "settings":
            continue
        database[name].delete_many({"_id": {"$ne": admin_id}} if name == "users" else {})
        rows = [r for r in payload["collections"].get(name, []) if name != "users" or r["_id"] != admin_id]
        if rows:
            database[name].insert_many(rows, ordered=True)
    database.settings.delete_many({"_id": {"$ne": "global"}})
    settings = payload["collections"].get("settings", [])
    for row in settings:
        if row["_id"] != "global":
            database.settings.insert_one(row)
    global_settings = next((r for r in settings if r["_id"] == "global"), {"_id": "global"})
    database.settings.replace_one({"_id": "global"}, global_settings, upsert=True)


def apply(database, values, plan, *, confirm_target, allow_empty_reviews=False, public_origin=None):
    fingerprint = target_fingerprint(values)
    if confirm_target != fingerprint or plan["target_fingerprint"] != fingerprint:
        raise ValueError("Explicit target fingerprint does not match the selected database")
    verify_plan(plan)
    admin = configured_admin(database, values)
    if admin["_id"] != plan["admin_id"] or admin["password_hash"] != plan["admin_password_hash"]:
        raise ValueError("Super-admin identity changed since preparation; prepare again")
    report = summary(plan)
    if not allow_empty_reviews and any(sum(counts.values()) < MINIMUM_REVIEWS for counts in report["review_counts_by_rating"].values()):
        raise ValueError("Genuine review data is still incomplete; no production data was changed")
    original_settings = database.settings.find_one({"_id": "global"}) or {"_id": "global"}
    if original_settings.get("reset_in_progress"):
        raise ValueError("A reset is already in progress; inspect its backup before continuing")
    database.settings.update_one({"_id": "global"}, {"$set": {"bootstrap_managed": True, "reset_in_progress": True}}, upsert=True)
    backup_path = None
    destructive_started = False
    try:
        time.sleep(15)  # Drain in-flight requests after new API requests are fenced.
        if public_origin:
            probe = requests.get(public_origin.rstrip("/") + "/api/public/stores/reset-protection-check", timeout=45)
            if probe.status_code != 503:
                raise ValueError("Production maintenance fence is not active; no records were deleted")
            print(json.dumps({"production_maintenance_fence_verified": True}), flush=True)
        backup_path = backup(database, values, original_settings=original_settings)
        payload = load_protected(backup_path)
        if payload["target_fingerprint"] != fingerprint:
            raise ValueError("Backup target mismatch")
        destructive_started = True
        for name in database.list_collection_names():
            if name.startswith("system.") or name == "settings":
                continue
            database[name].delete_many({"_id": {"$ne": admin["_id"]}} if name == "users" else {})
        database.settings.delete_many({"_id": {"$ne": "global"}})
        database.settings.replace_one({"_id": "global"}, {"_id": "global", "bootstrap_managed": True, "reset_in_progress": True,
            "cooldown_months": 6, "default_language": "en", "platform_name": "Amperaa Review", "ai_enabled": False, "bootstrap_profile": PROFILE}, upsert=True)
        for name, rows in plan["collections"].items():
            if rows:
                database[name].insert_many(rows, ordered=True)
        validate_database(database, plan)
        database.settings.update_one({"_id": "global"}, {"$set": {"reset_in_progress": False, "bootstrap_completed_at": utcnow()}})
        print(json.dumps({"applied": True, "backup": str(backup_path), "target_fingerprint": fingerprint}))
    except BaseException:
        if destructive_started and backup_path:
            restore(database, load_protected(backup_path), admin["_id"])
        else:
            database.settings.replace_one({"_id": "global"}, original_settings, upsert=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "verify", "backup", "import-reviews", "apply"])
    parser.add_argument("--plan", type=Path, default=LOCAL / "plan.json.gz.dpapi")
    parser.add_argument("--confirm-target")
    parser.add_argument("--allow-production-reset", action="store_true")
    parser.add_argument("--allow-empty-reviews", action="store_true")
    parser.add_argument("--reviews-file", type=Path)
    parser.add_argument("--public-origin", help="Verify the deployed maintenance fence before deleting any data")
    args = parser.parse_args()
    if args.command == "verify":
        plan = load_protected(args.plan)
        verify_plan(plan)
        print(json.dumps({**summary(plan), "validation": verify_application_contracts(plan)}, indent=2))
        return
    if args.command == "import-reviews":
        if not args.reviews_file:
            parser.error("Provide --reviews-file with source-attributed JSONL review records")
        plan = import_reviews(load_protected(args.plan), args.reviews_file)
        verify_plan(plan)
        save_protected(args.plan, plan)
        (LOCAL / "summary.json").write_text(json.dumps(summary(plan), indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps(summary(plan), indent=2))
        return
    if args.command == "apply" and not args.allow_production_reset:
        parser.error("Destructive execution requires --allow-production-reset and an explicit matching target fingerprint")
    values = config()
    with MongoClient(values["MONGO_URL"], serverSelectionTimeoutMS=15000) as client:
        database = client[values["DB_NAME"]]
        configured_admin(database, values)
        if args.command == "prepare":
            prepare(database, values, json.load(sys.stdin))
        elif args.command == "backup":
            backup(database, values)
        else:
            apply(database, values, load_protected(args.plan), confirm_target=args.confirm_target, allow_empty_reviews=args.allow_empty_reviews, public_origin=args.public_origin)


if __name__ == "__main__":
    main()
