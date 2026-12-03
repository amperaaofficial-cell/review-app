"""Offline regressions: topic configuration owns chips; CSV tags only match reviews."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "review_topic_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
import routes_public as public
import routes_v3_public as storefront
import routes_v3_super as admin


class ReviewTopicTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = {"_id": ObjectId(), "industry": "clinic", "features": {"reviews": True}}
        self.configured = [
            {"_id": ObjectId(), "key": "staff", "labels": {"en": "Clinic team"}, "ratings": [1, 2, 3, 4, 5]},
            {"_id": ObjectId(), "key": "waiting_time", "labels": {"en": "Waiting time"}, "ratings": [4, 5]},
        ]
        cursor = SimpleNamespace(to_list=AsyncMock(return_value=self.configured))
        self.db = SimpleNamespace(review_topics=SimpleNamespace(find=Mock(return_value=cursor)))

    async def test_storefront_and_preview_keep_configured_labels_and_ratings_without_reading_csv_library(self):
        # No library collection is provided: loading chips must not depend on CSV data.
        out = {}
        with patch.object(storefront, "db", self.db), patch.object(public, "db", self.db), \
                patch.object(public, "store_access", AsyncMock(return_value=self.store)):
            await storefront.v3_payload(self.store, out)
            preview = await public.preview_topics(store_id=str(self.store["_id"]), user={"role": "store_admin"})
        self.assertEqual(out["topics"], preview)
        self.assertEqual([t["key"] for t in preview], ["staff", "waiting_time"])
        self.assertEqual(preview[0]["labels"], {"en": "Clinic team"})
        self.assertEqual(preview[1]["ratings"], [4, 5])
        scope = self.db.review_topics.find.call_args.args[0]
        self.assertTrue(scope["active"])
        self.assertEqual(scope["$or"][1], {"store_ids": self.store["_id"]})

    async def test_only_adding_a_configured_topic_adds_a_chip(self):
        out = {}
        with patch.object(storefront, "db", self.db):
            await storefront.v3_payload(self.store, out)
            self.assertEqual(len(out["topics"]), 2)
            self.configured.append({"_id": ObjectId(), "key": "care", "labels": {"en": "Care"}})
            await storefront.v3_payload(self.store, out)
            self.assertEqual([t["key"] for t in out["topics"]], ["staff", "waiting_time", "care"])

    async def test_admin_store_filter_includes_explicit_and_inherited_topics_with_pagination(self):
        user = {"role": "super_admin"}
        find = AsyncMock(return_value=(self.configured, 2))
        with patch.object(admin, "table_find", find), \
                patch.object(admin, "store_access", AsyncMock(return_value=self.store)) as access:
            result = await admin.topics(page=2, size=10, store_id=str(self.store["_id"]), user=user)
        access.assert_awaited_once_with(str(self.store["_id"]), user)
        self.assertEqual(find.call_args.args[1], {"$or": [
            {"store_ids": self.store["_id"]},
            {"store_ids": {"$size": 0}, "industry": {"$in": [None, "", "clinic"]}},
        ]})
        self.assertEqual(find.call_args.args[3:5], (2, 10))
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["page"], 2)

    async def test_admin_all_stores_retains_unfiltered_list(self):
        find = AsyncMock(return_value=([], 0))
        with patch.object(admin, "table_find", find), patch.object(admin, "store_access", AsyncMock()) as access:
            result = await admin.topics(user={"role": "super_admin"})
        access.assert_not_awaited()
        self.assertEqual(find.call_args.args[1], {})
        self.assertEqual(result, [])
