"""Customer-only final checkout, ownership, and retry tests (no live database)."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "checkout_auth_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError
import routes_hospitality as h


class CheckoutAuthTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.sid, self.uid, self.rid = ObjectId(), ObjectId(), ObjectId()
        self.store = {"_id": self.sid, "features": {"menu_catalog": True, "ordering": True, "room_bookings": True}}
        self.customer = {"_id": self.uid, "role": "customer", "email": "verified@example.com"}
        self.db = SimpleNamespace(service_requests=SimpleNamespace(find_one=AsyncMock(return_value=None),
            insert_one=AsyncMock(return_value=SimpleNamespace(inserted_id=self.rid))),
            service_counters=SimpleNamespace(find_one_and_update=AsyncMock(return_value={"value": 1})))
        for p in (patch.object(h, "db", self.db), patch.object(h, "live_store", AsyncMock(return_value=self.store))):
            p.start(); self.addCleanup(p.stop)

    def body(self, kind="order"):
        return h.ServiceIn(kind=kind, request_key="request-key-123456", name="Customer", phone="1234567890", email="untrusted@example.com",
            visit_token="a" * 64, qr_code="TABLE123", items=[{"item_id": str(ObjectId()), "quantity": 2}])

    async def test_guest_cannot_submit_orders_or_bookings_even_with_contacts_and_visit_credentials(self):
        with patch.object(h, "optional_user", AsyncMock(return_value=None)):
            for kind in ("order", "room"):
                with self.assertRaises(HTTPException) as exc: await h.create_request("store", self.body(kind), None)
                self.assertEqual(exc.exception.status_code, 401)
        self.db.service_requests.find_one.assert_not_awaited()
        self.db.service_requests.insert_one.assert_not_awaited()
        self.db.service_counters.find_one_and_update.assert_not_awaited()

    async def test_console_accounts_cannot_place_customer_orders(self):
        for role in ("store_admin", "super_admin"):
            with patch.object(h, "optional_user", AsyncMock(return_value={**self.customer, "role": role})):
                with self.assertRaises(HTTPException) as exc: await h.create_request("store", self.body(), None)
                self.assertEqual(exc.exception.status_code, 403)
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_submitted_request_belongs_to_the_authenticated_customer_and_uses_verified_email(self):
        contact_id = ObjectId()
        with patch.object(h, "optional_user", AsyncMock(return_value=self.customer)), patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"), patch.object(h, "table_context", AsyncMock(return_value={"label": "Table 1", "code": "TABLE123"})), patch.object(h, "price_lines", AsyncMock(return_value=([], 25, 1))), patch("store_customers.service_contact", AsyncMock(return_value={"_id": contact_id})):
            result = await h.create_request("store", self.body(), None)
        saved = self.db.service_requests.insert_one.call_args.args[0]
        self.assertEqual(saved["customer_id"], self.uid)
        self.assertEqual(saved["store_customer_id"], contact_id)
        self.assertEqual(saved["email"], "verified@example.com")
        self.assertEqual(saved["store_id"], self.sid)
        self.assertNotIn("customer_id", result)

    async def test_same_customer_retry_returns_the_original_receipt_without_a_second_order(self):
        self.db.service_requests.find_one.return_value = {"_id": self.rid, "customer_id": self.uid, "receipt_token": "own-receipt"}
        with patch.object(h, "optional_user", AsyncMock(return_value=self.customer)):
            result = await h.create_request("store", self.body(), None)
        self.assertEqual(result["receipt_token"], "own-receipt")
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_a_different_account_cannot_reuse_an_existing_request_key(self):
        self.db.service_requests.find_one.return_value = {"_id": self.rid, "customer_id": ObjectId(), "receipt_token": "private-receipt"}
        with patch.object(h, "optional_user", AsyncMock(return_value=self.customer)):
            with self.assertRaises(HTTPException) as exc: await h.create_request("store", self.body(), None)
        self.assertEqual(exc.exception.status_code, 409)
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_history_on_another_device_is_scoped_to_customer_and_store_without_table_credentials(self):
        with patch.object(h, "optional_user", AsyncMock(return_value=self.customer)):
            scope = await h.tracking_scope(self.store, h.TrackingIn(history=True), None)
        self.assertEqual(scope, {"store_id": self.sid, "$or": [{"customer_id": self.uid}]})


class CheckoutHttpTests(unittest.TestCase):
    def test_bulk_store_data_delete_route_is_removed(self):
        import routes_v3_public as public
        app = FastAPI(); app.include_router(public.router)
        with TestClient(app) as client:
            self.assertEqual(client.delete("/api/public/stores/demo/prefs").status_code, 405)


    def test_anonymous_final_submission_is_401_over_http(self):
        app = FastAPI(); app.include_router(h.router)
        store = {"_id": ObjectId(), "features": {"menu_catalog": True, "ordering": True, "room_bookings": True}}
        with patch.object(h, "live_store", AsyncMock(return_value=store)):
            with TestClient(app) as client:
                for kind in ("order", "room"):
                    response = client.post("/api/public/stores/store/service-requests", json={"kind": kind, "request_key": "request-key-123456", "name": "Guest", "phone": "1234567890", "items": [{"item_id": str(ObjectId()), "quantity": 1}]})
                    self.assertEqual(response.status_code, 401)
                    self.assertIn("Sign in", response.json()["detail"])
