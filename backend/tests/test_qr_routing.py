"""Offline regressions for permanent QR links and table scan context."""
import os
import sys
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import urlsplit, parse_qs
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "qr_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import HTTPException
from starlette.requests import Request
from pymongo.errors import DuplicateKeyError, PyMongoError
import core
import routes_v3_public as public
import routes_v3_store as admin
import routes_hospitality as hospitality
from qr_routing import qr_path, effective_qr_kind, legacy_frontend_origin

class QrTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = {"_id": ObjectId(), "slug": "demo", "features": {"qr_codes": True}}
        self.qr = {"_id": ObjectId(), "store_id": self.store["_id"], "code": "PERMANENT", "kind": "table", "label": "Table 4", "active": True, "target": "", "created_at": datetime(2000, 1, 1, tzinfo=timezone.utc)}
        self.db = SimpleNamespace(qr_links=SimpleNamespace(find_one=AsyncMock(return_value=self.qr)), stores=SimpleNamespace(find_one=AsyncMock(return_value=self.store)), analytics_events=SimpleNamespace(insert_one=AsyncMock()))
        self.request = Request({"type": "http", "method": "GET", "scheme": "http", "server": ("localhost", 8000), "path": "/api/public/q/PERMANENT", "query_string": b"", "headers": [], "client": ("127.0.0.1", 1234)})

    def test_all_qr_types_have_supported_destinations(self):
        expected = {"store": "", "counter": "", "campaign": "", "review": "/review", "menu": "/explore", "catalog": "/explore", "product": "/explore", "feedback": "/feedback", "offer": "/rewards", "loyalty": "/rewards", "table": "/explore", "booking": "/book"}
        for kind, suffix in expected.items():
            path = qr_path({**self.qr, "kind": kind, "label": "QR"}, "demo")
            self.assertEqual(urlsplit(path).path, "/s/demo" + suffix)
            self.assertEqual(parse_qs(urlsplit(path).query)["qr"], ["PERMANENT"])

    def test_aliases_and_specific_item_catalog_destinations(self):
        for target, expected in (("/store/", ""), ("menu", "/explore"), ("booking", "/book"), ("offers", "/rewards"), ("item/abc123", "/item/abc123"), ("catalog/abc123", "/catalog/abc123")):
            self.assertEqual(urlsplit(qr_path({**self.qr, "kind": "review", "target": target}, "demo")).path, "/s/demo" + expected)

    def test_only_numbered_legacy_table_labels_gain_table_context(self):
        for label in ("table 9", "Table8", "Table #12", "Table No. 4"):
            self.assertEqual(effective_qr_kind({"label": label, "kind": "store"}), "table")
        for qr in ({"label": "Hotel reception", "kind": "store"}, {"label": "Table rewards", "kind": "store"}, {"label": "Table 9", "kind": "review"}, {"label": "Table 9", "kind": "store", "target": "review"}):
            self.assertNotEqual(effective_qr_kind(qr), "table")

    async def test_old_code_resolves_without_age_expiration(self):
        with patch.object(public, "db", self.db), patch.object(core, "store_is_live", return_value=True):
            response = await public.qr_resolve("permanent", self.request)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(json.loads(response.body)["path"], "/s/demo/explore?src=qr&qr=PERMANENT")
        self.db.qr_links.find_one.assert_awaited_once_with({"code": "PERMANENT", "active": True})

    async def test_analytics_failure_does_not_break_scanning(self):
        self.db.analytics_events.insert_one.side_effect = PyMongoError("Analytics offline")
        with patch.object(public, "db", self.db), patch.object(core, "store_is_live", return_value=True), self.assertLogs(public.__name__, level="WARNING"):
            self.assertIn("/s/demo/explore", await public.resolve_qr("PERMANENT", self.request))

    async def test_disabled_and_inactive_business_codes_are_still_blocked(self):
        with patch.object(public, "db", self.db), patch.object(core, "store_is_live", return_value=False):
            with self.assertRaises(HTTPException): await public.resolve_qr("PERMANENT", self.request)
        self.db.qr_links.find_one.return_value = None
        with patch.object(public, "db", self.db):
            with self.assertRaises(HTTPException): await public.resolve_qr("PERMANENT", self.request)

    async def test_legacy_numbered_table_supports_food_order_context(self):
        self.qr.update(kind="store", label="table 9")
        with patch.object(hospitality, "db", self.db), patch.object(hospitality, "live_store", AsyncMock(return_value=self.store)):
            result = await hospitality.table_context("demo", "permanent")
        self.assertEqual(result, {"label": "table 9", "code": "PERMANENT"})
        self.assertEqual(self.db.qr_links.find_one.call_args.args[0]["store_id"], self.store["_id"])

    async def test_non_table_qr_cannot_authorize_food_order(self):
        self.qr.update(kind="review")
        with patch.object(hospitality, "db", self.db), patch.object(hospitality, "live_store", AsyncMock(return_value=self.store)):
            with self.assertRaises(HTTPException): await hospitality.table_context("demo", "PERMANENT")

    def test_old_api_port_links_use_configured_frontend_not_arbitrary_headers(self):
        with patch.dict(os.environ, {"FRONTEND_URL": "", "CORS_ORIGINS": "http://localhost:3000,http://127.0.0.1:3000"}):
            self.assertEqual(legacy_frontend_origin(self.request), "http://localhost:3000")
        with patch.dict(os.environ, {"FRONTEND_URL": "https://app.example.com/"}):
            self.assertEqual(legacy_frontend_origin(self.request), "https://app.example.com")

    async def test_destination_edit_keeps_printed_code(self):
        self.db.qr_links.find_one_and_update = AsyncMock(return_value=self.qr)
        with patch.object(admin, "db", self.db), patch.object(admin, "authorize", AsyncMock(return_value=self.store)), patch.object(admin, "audit", AsyncMock()):
            await admin.edit_qr(str(self.store["_id"]), str(self.qr["_id"]), admin.QrIn(label="Table 4", kind="table", target="menu"), self.request, {})
        fields = self.db.qr_links.find_one_and_update.call_args.args[1]["$set"]
        self.assertNotIn("code", fields)
        self.assertNotIn("expires_at", fields)

    async def test_creation_retries_code_collision_without_expiry(self):
        self.db.qr_links.insert_one = AsyncMock(side_effect=[DuplicateKeyError("collision"), SimpleNamespace(inserted_id=ObjectId())])
        with patch.object(admin, "db", self.db), patch.object(admin, "authorize", AsyncMock(return_value=self.store)), patch.object(admin, "audit", AsyncMock()), patch.object(admin, "rand_code", side_effect=["COLLIDE1", "UNIQUE12"]):
            result = await admin.add_qr(str(self.store["_id"]), admin.QrIn(label="Table 4", kind="table"), self.request, {})
        self.assertEqual(result["code"], "UNIQUE12")
        self.assertNotIn("expires_at", result)
