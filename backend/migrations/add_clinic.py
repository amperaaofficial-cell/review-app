"""Add one sourced clinic atomically; never reset or modify existing tenant data."""
import argparse
import hashlib
import json
import os
from io import BytesIO
from pathlib import Path

import requests
from bson import ObjectId
from pymongo import MongoClient
from PIL import Image

from fresh_start import (ROOT, backup, config, configured_admin, load_protected,
                         save_protected, target_fingerprint, utcnow)
from fresh_start_profiles import FEATURES

MIGRATION = "add-aarav-clinic-v1"
LOCAL = ROOT / ".local-migrations" / "clinic-addition"
SOURCE = "https://www.aaravclinicbydralokshah.com/"
SLUG = "aarav-clinic-dr-alok-shah"
IMAGES = {
    "logo": "https://fplogoimages.withfloats.com/new-mobile/69ba56a44e11f15dbd94b449.jpg",
    "cover": "https://backgroundimages.withfloats.com/new-mobile/6833f37e26118905b159ba5c.png",
    "gallery1": "https://backgroundimages.withfloats.com/new-mobile/6833f2d4a7066194df694f14.png",
    "gallery2": "https://backgroundimages.withfloats.com/new-mobile/6833f2bc1f5e0ea14daff917.png",
    "gallery3": "https://backgroundimages.withfloats.com/new-mobile/68199893530951dcf7487fcf.png",
    "physician": "https://productimages.withfloats.com/staffimages/actual/6825817e774543cba8488875dralokshah",
    "doctor": "https://fpimages.withfloats.com/tile/6867c0e7dc53b12e9a423a0f.jpeg",
    "diabetes": "https://fpimages.withfloats.com/tile/686772897607d225af38c378.jpg",
    "pressure": "https://fpimages.withfloats.com/tile/68677288cc6c3c71c1b7e3b0.jpg",
    "thyroid": "https://fpimages.withfloats.com/tile/681313816d41522872bb4644.jpg",
    "adult": "https://productimages.withfloats.com/serviceimages/tile/69a280e32d00d164964c02491772257507.524535.jpeg",
    "travel": "https://productimages.withfloats.com/serviceimages/tile/69a286f0535ccdecc7a2df251772259055.737149.jpeg",
    "fever": "https://productimages.withfloats.com/serviceimages/tile/69a27bd0ff4e60a8c0c446131772256208.0213242.jpeg",
}
ALLOWED = {"stores", "catalogs", "menu_categories", "menu_items", "qr_links"}


def build_plan(admin, fingerprint):
    when, sid = utcnow(), ObjectId()
    enabled = {"qr_codes", "menu_catalog", "social_links", "analytics", "widgets", "page_builder"}
    store = {
        "_id": sid, "name": "Aarav Clinic — Dr. Alok Shah", "slug": SLUG,
        "industry": "medical-clinic", "active": True, "status": "active",
        "description": "Physician-led consultations in Surat. Explore primary care, ongoing condition reviews and vaccination services. Vesu and Nanpura branch details are published on the clinic's official website.",
        "welcome_message": "Independent reference profile using published clinic information. Confirm services and appointments directly with the clinic.",
        "primary_color": "#267F83", "secondary_color": "#69B1B1",
        "logo_url": IMAGES["logo"], "cover_url": IMAGES["cover"],
        "gallery": [IMAGES["gallery" + str(i)] for i in range(1, 4)],
        "website": SOURCE, "email": "dralok.83@gmail.com", "phone": "+91 70699 22255",
        "whatsapp": "+917069922255", "google_review_url": None,
        "address": "Vesu: Ground Floor, SNS Business Park, opposite J.H. School, Surat 395007. Nanpura: 1st Floor, Milestone Elite, Babu Nivas Gali, Surat 395001.",
        "hours": "Mon–Sat: Vesu 10 AM–1 PM; Nanpura 4–8 PM. Sunday closed. Confirm before visiting.",
        "maps_url": "https://www.google.com/maps/search/?api=1&query=Aarav+Clinic+Dr+Alok+Shah+SNS+Business+Park+Vesu+Surat",
        "features": {key: key in enabled for key in FEATURES}, "ordering_enabled": False,
        "owner_permissions": {key: True for key in ["edit_profile", "edit_branding", "edit_social", "manage_menu", "manage_stamps"]},
        "action_permissions": {}, "default_language": "en", "enabled_languages": ["en"],
        "catalog_label": "Care & Clinic Information", "currency": "INR", "timezone": "Asia/Kolkata",
        "show_amperaa_branding": True, "social_links": [], "ai": {"mode": "disabled"},
        "home_sections": [{"key": key, "visible": True} for key in ["featured", "catalogs", "gallery", "info"]],
        "subscription": {"plan_key": "managed-business", "plan_name": "Business", "status": "legacy"},
        "reference_source": SOURCE, "reference_profile": True, "migration_key": MIGRATION,
        "created_by": admin["_id"], "created_at": when, "updated_at": when,
    }
    collections = {name: [] for name in ALLOWED}
    collections["stores"] = [store]
    groups = [
        ("Consultations & Doctor", [
            ("Primary Physician Care", "Contact the clinic about a physician consultation and current availability.", "physician"),
            ("Meet Dr. Alok Shah", "The clinic lists MBBS, MD (Internal Medicine), IDCCM and FCCM. Read the official doctor profile.", "doctor"),
        ]),
        ("Ongoing Health Care", [
            ("Diabetes", "Ask the clinic about its published diabetes consultation service.", "diabetes"),
            ("Blood Pressure", "Enquire directly about blood-pressure consultations and follow-up availability.", "pressure"),
            ("Thyroid Care", "Discuss thyroid-related consultation availability with the clinic.", "thyroid"),
        ]),
        ("Vaccinations & Fever Care", [
            ("Adult Vaccination", "Confirm adult vaccine availability and suitability with the doctor.", "adult"),
            ("Travel Vaccination", "Ask the clinic about a pre-travel vaccination consultation.", "travel"),
            ("Typhoid Fever", "Contact the clinic about its listed fever consultation service.", "fever"),
        ]),
    ]
    for order, (name, services) in enumerate(groups):
        cid, category = ObjectId(), ObjectId()
        collections["catalogs"].append({"_id": cid, "store_id": sid, "name": name, "type": "services",
            "slug": ["consultations-doctor", "ongoing-health-care", "vaccinations-fever-care"][order],
            "description": "Published clinic services and information. Contact the clinic for details.",
            "active": True, "sort": order, "translations": {}, "created_at": when})
        collections["menu_categories"].append({"_id": category, "store_id": sid, "catalog_id": cid,
            "name": name, "sort": order, "active": True, "created_at": when})
        for title, description, photo in services:
            collections["menu_items"].append({"_id": ObjectId(), "store_id": sid, "catalog_id": cid,
                "category_id": category, "name": title, "description": description, "short_description": description,
                "price": None, "service_kind": "display", "active": True, "available": True,
                "image_url": IMAGES[photo], "images": [{"url": IMAGES[photo], "alt": "Official clinic website image — " + title}],
                "featured": True, "bestseller": False, "sort": len(collections["menu_items"]),
                "tags": [], "allergens": [], "variants": [], "translations": {},
                "reference_source": SOURCE + ("our-doctors/1" if photo == "doctor" else ""),
                "created_at": when, "updated_at": when})
    for kind, label in [("store", "Clinic information"), ("catalog", "Browse clinic services")]:
        collections["qr_links"].append({"_id": ObjectId(), "store_id": sid, "label": label, "kind": kind,
            "target": "", "code": ("AC" + str(sid)[-8:] + kind[0]).upper(), "source": "in_store",
            "campaign": "", "template": "minimal", "active": True, "created_at": when})
    return {"migration": MIGRATION, "target_fingerprint": fingerprint, "admin_id": admin["_id"],
            "admin_password_hash": admin["password_hash"], "collections": collections, "assets": [],
            "references": [SOURCE, SOURCE + "our-doctors/1", SOURCE + "image-gallery/1"]}


def validate(plan):
    data = plan["collections"]
    if plan["migration"] != MIGRATION or set(data) != ALLOWED or len(data["stores"]) != 1:
        raise ValueError("Only this additive clinic profile is supported")
    store = data["stores"][0]
    if store["slug"] != SLUG or store.get("migration_key") != MIGRATION:
        raise ValueError("Unexpected clinic identity")
    if any(store["features"].get(k) for k in ["reviews", "bookings", "ordering", "room_bookings", "customer_auth"]):
        raise ValueError("Reviews and unconnected patient intake must remain disabled")
    catalogs = {c["_id"] for c in data["catalogs"]}
    slugs = [c.get("slug") for c in data["catalogs"]]
    if not all(slugs) or len(set(slugs)) != len(slugs):
        raise ValueError("Catalog slugs must be present and unique within the clinic")
    categories = {c["_id"]: c["catalog_id"] for c in data["menu_categories"]}
    for name, rows in data.items():
        if len({r["_id"] for r in rows}) != len(rows):
            raise ValueError("Duplicate IDs")
        if name != "stores" and any(r.get("store_id") != store["_id"] for r in rows):
            raise ValueError("Cross-store reference")
    for item in data["menu_items"]:
        if item["catalog_id"] not in catalogs or categories.get(item["category_id"]) != item["catalog_id"]:
            raise ValueError("Invalid catalog/category reference")
        if item["service_kind"] != "display" or item["price"] is not None:
            raise ValueError("No invented prices or purchasable medical services")
    if len(data["catalogs"]) != 3 or len(data["menu_items"]) != 8:
        raise ValueError("The homepage requires its three populated catalogs and eight cards")
    if any(q["code"] != q["code"].upper() for q in data["qr_links"]):
        raise ValueError("QR codes must be uppercase for the public resolver")
    return True


def verify_models(plan):
    os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
    os.environ.setdefault("DB_NAME", "offline_clinic_validation")
    from routes_store import StoreIn, CategoryIn, ItemIn
    from routes_v3_store import CatalogIn, QrIn
    for collection, model in [("stores", StoreIn), ("catalogs", CatalogIn), ("menu_categories", CategoryIn), ("menu_items", ItemIn), ("qr_links", QrIn)]:
        for row in plan["collections"][collection]:
            values = {k: str(v) if isinstance(v, ObjectId) else v for k, v in row.items() if k in model.model_fields}
            model.model_validate(values)


def verify_assets(plan, download=False):
    if download:
        directory = LOCAL / "assets"
        directory.mkdir(parents=True, exist_ok=True)
        for purpose, url in IMAGES.items():
            response = requests.get(url, timeout=30)
            response.raise_for_status()
            # The clinic's doctor JPEG is served as text/plain. Verify actual
            # raster content rather than trusting the CDN's MIME header.
            with Image.open(BytesIO(response.content)) as image:
                if image.format not in {"JPEG", "PNG", "WEBP"}:
                    raise ValueError("Clinic asset is not a supported raster image")
                image.verify()
            path = directory / (purpose + ".image")
            path.write_bytes(response.content)
            plan["assets"].append({"purpose": purpose, "url": url, "source_page": SOURCE,
                "local_file": str(path), "sha256": hashlib.sha256(response.content).hexdigest()})
    if {a["url"] for a in plan["assets"]} != set(IMAGES.values()):
        raise ValueError("Missing clinic image verification")
    if len({a["sha256"] for a in plan["assets"]}) != len(IMAGES):
        raise ValueError("Repeated image content")
    for asset in plan["assets"]:
        if hashlib.sha256(Path(asset["local_file"]).read_bytes()).hexdigest() != asset["sha256"]:
            raise ValueError("Cached clinic image changed")


def apply(database, values, plan, confirm_target):
    if confirm_target != target_fingerprint(values) or plan["target_fingerprint"] != confirm_target:
        raise ValueError("Database fingerprint mismatch")
    validate(plan)
    verify_models(plan)
    verify_assets(plan)
    admin = configured_admin(database, values)
    if (admin["_id"], admin["password_hash"]) != (plan["admin_id"], plan["admin_password_hash"]):
        raise ValueError("Configured administrator changed since preparation")
    previous = database.migration_runs.find_one({"_id": MIGRATION})
    if previous:
        return {"already_applied": True, "store_code": previous["store_code"], "slug": SLUG}
    if database.stores.find_one({"slug": SLUG}):
        raise ValueError("Clinic slug already exists; existing records will not be overwritten")
    backup_path = backup(database, values)

    def insert(session):
        previous = database.migration_runs.find_one({"_id": MIGRATION}, session=session)
        if previous:
            return {"already_applied": True, "store_code": previous["store_code"], "slug": SLUG}
        used = {s.get("store_code") for s in database.stores.find({}, {"store_code": 1}, session=session)}
        code = next((n for n in range(1001, 10000) if n not in used), None)
        if code is None:
            raise ValueError("No four-digit store code is available")
        plan["collections"]["stores"][0]["store_code"] = code
        for name in ["stores", "catalogs", "menu_categories", "menu_items", "qr_links"]:
            database[name].insert_many(plan["collections"][name], session=session)
        receipt = {"_id": MIGRATION, "store_id": plan["collections"]["stores"][0]["_id"],
                   "store_code": code, "applied_at": utcnow(), "applied_by": admin["_id"], "backup": str(backup_path)}
        database.migration_runs.insert_one(receipt, session=session)
        return {"applied": True, "store_code": code, "slug": SLUG,
                "counts": {k: len(v) for k, v in plan["collections"].items()}, "reviews_added": 0}

    with database.client.start_session() as session:
        return session.with_transaction(insert)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "verify", "apply"])
    parser.add_argument("--plan", type=Path, default=LOCAL / "plan.json.gz.dpapi")
    parser.add_argument("--confirm-target")
    args = parser.parse_args()
    if args.command == "verify":
        plan = load_protected(args.plan)
        validate(plan)
        verify_models(plan)
        verify_assets(plan)
        print(json.dumps({"verified": True, "counts": {k: len(v) for k, v in plan["collections"].items()}}))
        return
    values = config()
    with MongoClient(values["MONGO_URL"], serverSelectionTimeoutMS=15000) as client:
        database = client[values["DB_NAME"]]
        if args.command == "prepare":
            plan = build_plan(configured_admin(database, values), target_fingerprint(values))
            validate(plan)
            verify_models(plan)
            verify_assets(plan, download=True)
            save_protected(args.plan, plan)
            print(json.dumps({"prepared": True, "target_fingerprint": plan["target_fingerprint"], "plan": str(args.plan)}))
        else:
            result = apply(database, values, load_protected(args.plan), args.confirm_target)
            (LOCAL / "execution-receipt.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
            print(json.dumps(result))


if __name__ == "__main__":
    main()
