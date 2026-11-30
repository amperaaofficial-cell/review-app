"""Use only in-memory fixtures: these tests must never connect to a real database."""
import copy
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "migrations"))
import fresh_start as migration


def fixture():
    admin = {"_id": ObjectId(), "email": "admin@example.test", "password_hash": "unchanged-hash", "role": "super_admin", "active": True}
    stores = [{"_id": ObjectId(), "name": name, "slug": name, "store_code": 1001 + i, "industry": industry, "primary_color": "#000000", "features": {}}
              for i, (name, industry) in enumerate([("company", "technology"), ("gym", "gym"), ("cafe", "cafe")])]
    users = [{"_id": ObjectId(), "email": f"user{i}@example.test", "role": "customer"} for i in range(7)]
    topics = [{"_id": ObjectId(), "store_ids": [store["_id"]], "key": "topic" + str(i), "ratings": [1, 2, 3, 4, 5]} for store in stores for i in range(5)]
    members = [{"_id": ObjectId(), "store_id": stores[2]["_id"], "user_id": user["_id"], "role": "staff", "service_permissions": {"orders": True}} for user in users[:2]]
    values = {"MONGO_URL": "mongodb://fixture.invalid:27017", "DB_NAME": "fixture"}
    plan = {"profile": migration.PROFILE, "prepared_at": datetime.now(timezone.utc), "target_fingerprint": migration.target_fingerprint(values),
            "admin_id": admin["_id"], "admin_password_hash": admin["password_hash"], "assets": [],
            "collections": {"users": users, "stores": stores, "review_topics": topics, "store_memberships": members, "catalogs": [], "menu_categories": [], "menu_items": [], "gbp_reviews": []}}
    return admin, values, plan


class Collection:
    def __init__(self, rows=()):
        self.rows = copy.deepcopy(list(rows))
        self.fail_insert = False

    @staticmethod
    def matches(row, query):
        return all(row.get(k) != v["$ne"] if isinstance(v, dict) and "$ne" in v else row.get(k) == v for k, v in query.items())

    def find_one(self, query):
        return next((copy.deepcopy(r) for r in self.rows if self.matches(r, query)), None)

    def delete_many(self, query):
        self.rows = [r for r in self.rows if not self.matches(r, query)]

    def insert_many(self, rows, **kwargs):
        if self.fail_insert:
            self.fail_insert = False
            raise RuntimeError("Injected import failure")
        self.rows.extend(copy.deepcopy(rows))

    def insert_one(self, row):
        self.rows.append(copy.deepcopy(row))

    def replace_one(self, query, row, **kwargs):
        self.delete_many(query)
        self.insert_one(row)

    def update_one(self, query, update, **kwargs):
        found = next((r for r in self.rows if self.matches(r, query)), None)
        if found is None:
            found = dict(query)
            self.rows.append(found)
        found.update(copy.deepcopy(update["$set"]))

    def count_documents(self, query):
        return sum(self.matches(r, query) for r in self.rows)


class Database:
    def __init__(self, rows):
        self.collections = {k: Collection(v) for k, v in rows.items()}

    def __getitem__(self, name):
        return self.collections.setdefault(name, Collection())

    def __getattr__(self, name):
        return self[name]

    def list_collection_names(self):
        return list(self.collections)


class FreshStartTests(unittest.TestCase):
    def test_review_shortfall_blocks_every_database_write(self):
        admin, values, plan = fixture()
        database = Mock()
        with patch.object(migration, "configured_admin", return_value=admin):
            with self.assertRaisesRegex(ValueError, "review data is still incomplete"):
                migration.apply(database, values, plan, confirm_target=plan["target_fingerprint"])
        self.assertEqual(database.mock_calls, [])

    def test_wrong_database_fingerprint_stops_before_any_operation(self):
        _, values, plan = fixture()
        database = Mock()
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            migration.apply(database, values, plan, confirm_target="wrong-target", allow_empty_reviews=True)
        self.assertEqual(database.mock_calls, [])

    def test_import_failure_rolls_back_all_old_data_without_replacing_admin(self):
        admin, values, plan = fixture()
        before = {"users": [admin, {"_id": ObjectId(), "email": "old@example.test"}],
                  "stores": [{"_id": ObjectId(), "name": "Existing store"}],
                  "settings": [{"_id": "global", "platform_name": "Existing platform"}],
                  "audit_logs": [{"_id": ObjectId(), "action": "old"}]}
        database = Database(before)
        database["review_topics"].fail_insert = True
        payload = {"target_fingerprint": plan["target_fingerprint"], "collections": copy.deepcopy(before)}
        with patch.object(migration, "configured_admin", return_value=admin), patch.object(migration.time, "sleep"), patch.object(migration, "backup", return_value=Path("fixture-backup")), patch.object(migration, "load_protected", return_value=payload):
            with self.assertRaisesRegex(RuntimeError, "Injected"):
                migration.apply(database, values, plan, confirm_target=plan["target_fingerprint"], allow_empty_reviews=True)
        for name, rows in before.items():
            self.assertEqual(database[name].rows, rows)
        self.assertEqual(database.users.find_one({"_id": admin["_id"]})["password_hash"], "unchanged-hash")

    def test_successful_fixture_reset_preserves_admin_and_removes_unrelated_old_records(self):
        admin, values, plan = fixture()
        before = {"users": [admin, {"_id": ObjectId(), "email": "old@example.test"}], "stores": [{"_id": ObjectId()}],
                  "settings": [{"_id": "global"}], "old_collection": [{"_id": ObjectId()}]}
        database = Database(before)
        payload = {"target_fingerprint": plan["target_fingerprint"], "collections": copy.deepcopy(before)}
        with patch.object(migration, "configured_admin", return_value=admin), patch.object(migration.time, "sleep"), patch.object(migration, "backup", return_value=Path("fixture-backup")), patch.object(migration, "load_protected", return_value=payload), redirect_stdout(StringIO()):
            migration.apply(database, values, plan, confirm_target=plan["target_fingerprint"], allow_empty_reviews=True)
        self.assertEqual(database.users.find_one({"_id": admin["_id"]}), admin)
        self.assertEqual(database.users.count_documents({}), 8)
        self.assertEqual(database.stores.count_documents({}), 3)
        self.assertEqual(database.old_collection.count_documents({}), 0)
        self.assertFalse(database.settings.find_one({"_id": "global"})["reset_in_progress"])

    def test_duplicate_images_and_admin_replacement_are_rejected_in_preflight(self):
        admin, _, plan = fixture()
        plan["assets"] = [{"store_id": plan["collections"]["stores"][0]["_id"], "sha256": "same"}] * 2
        with self.assertRaisesRegex(ValueError, "repeats"):
            migration.verify_plan(plan)
        plan["assets"] = []
        plan["collections"]["users"][0]["_id"] = admin["_id"]
        with self.assertRaisesRegex(ValueError, "never be inserted"):
            migration.verify_plan(plan)

    def test_source_reviews_preserve_original_words_and_ratings_and_do_not_become_templates(self):
        _, _, plan = fixture()
        row = {"store_slug": "cafe", "review_id": "source-review-1", "rating": 2, "text": "Original customer wording, kept verbatim for attribution.",
               "reviewer": "Source customer", "source_url": "https://www.google.com/maps/reviews/fixture-1", "published_at": "2026-11-01T10:00:00+05:30", "tags": ["topic0"]}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "reviews.jsonl"
            path.write_text(json.dumps(row), encoding="utf-8")
            result = migration.import_reviews(plan, path)
            self.assertEqual(result["collections"]["gbp_reviews"][0]["comment"], row["text"])
            self.assertEqual(result["collections"]["gbp_reviews"][0]["star_rating"], "TWO")
            self.assertEqual(result["collections"].get("review_templates", []), [])
            path.write_text(json.dumps(row) + "\n" + json.dumps(row), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "duplicated"):
                migration.import_reviews(plan, path)
            row["source_url"] = "https://example.test/reviews/1"
            path.write_text(json.dumps(row), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "only original Google feedback"):
                migration.import_reviews(plan, path)
