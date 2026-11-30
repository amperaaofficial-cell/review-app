"""Enable clinic reviews, customer login and appointment requests, without reviews."""
import argparse
import json

from bson import ObjectId
from pymongo import MongoClient

from add_clinic import LOCAL, SLUG
from fresh_start import backup, config, configured_admin, target_fingerprint, utcnow
from fresh_start_profiles import topic

MIGRATION = "enable-aarav-clinic-engagement-v1"
TOPICS = [("staff", "Staff"), ("communication", "Communication"),
          ("waiting_time", "Waiting time"), ("cleanliness", "Cleanliness"), ("care", "Care experience")]


def changes(store):
    if store.get("slug") != SLUG or store.get("industry") != "medical-clinic":
        raise ValueError("Only the requested clinic can be updated")
    sections = [dict(s) for s in store.get("home_sections", [])]
    for key in ["review_cta", "booking"]:
        existing = next((s for s in sections if s.get("key") == key), None)
        if existing is not None:
            existing["visible"] = True
        else:
            sections.insert(0 if key == "review_cta" else 1, {"key": key, "visible": True})
    return {"features.reviews": True, "features.customer_auth": True, "features.bookings": True,
            "home_sections": sections,
            "welcome_message": "Independent reference profile. Appointment requests submitted here require confirmation in this app. For appointments directly with the clinic, use its official contact details.",
            "updated_at": utcnow()}


def apply(database, values, confirm_target):
    if confirm_target != target_fingerprint(values):
        raise ValueError("Database fingerprint mismatch")
    admin = configured_admin(database, values)
    if database.migration_runs.find_one({"_id": MIGRATION}):
        return {"already_applied": True}
    store = database.stores.find_one({"slug": SLUG})
    if not store:
        raise ValueError("Create the clinic store first")
    changes(store)
    backup_path = backup(database, values)

    def update(session):
        if database.migration_runs.find_one({"_id": MIGRATION}, session=session):
            return {"already_applied": True}
        current = database.stores.find_one({"_id": store["_id"]}, session=session)
        sid = current["_id"]
        database.stores.update_one({"_id": sid}, {"$set": changes(current)}, session=session)
        for key, label in TOPICS:
            database.review_topics.update_one({"store_ids": [sid], "key": key}, {"$setOnInsert":
                topic(sid, "medical-clinic", key, label, utcnow())}, upsert=True, session=session)
        for kind, label, target, suffix in [("review", "Write a clinic review", "", "R"),
                                          ("booking", "Request an appointment", "", "B"),
                                          ("store", "Customer sign in", "account", "A")]:
            database.qr_links.insert_one({"_id": ObjectId(), "store_id": sid, "label": label,
                "kind": kind, "target": target, "code": ("AC" + str(sid)[-8:] + suffix).upper(),
                "source": "in_store", "campaign": "", "template": "minimal", "active": True,
                "created_at": utcnow()}, session=session)
        database.migration_runs.insert_one({"_id": MIGRATION, "store_id": sid, "applied_by": admin["_id"],
            "applied_at": utcnow(), "backup": str(backup_path)}, session=session)
        return {"applied": True, "store_code": current["store_code"], "reviews_added": 0,
                "enabled": ["reviews", "customer_auth", "bookings"], "topic_count": len(TOPICS), "qr_links_added": 3}

    with database.client.start_session() as session:
        result = session.with_transaction(update)
    (LOCAL / "engagement-receipt.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-target", required=True)
    args = parser.parse_args()
    values = config()
    with MongoClient(values["MONGO_URL"], serverSelectionTimeoutMS=15000) as client:
        print(json.dumps(apply(client[values["DB_NAME"]], values, args.confirm_target)))


if __name__ == "__main__":
    main()
