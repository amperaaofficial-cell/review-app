"""Offline tests for service pricing, tenant boundaries and permission enforcement."""
import os
import sys
import unittest
from pathlib import Path
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "hospitality_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bson import ObjectId
from fastapi import HTTPException
import core
import routes_hospitality as h


class HospitalityTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = {"_id": ObjectId(), "features": {"menu_catalog": True, "ordering": True, "room_bookings": True}, "timezone": "Asia/Kolkata"}
        self.item = {"_id": ObjectId(), "store_id": self.store["_id"], "name": "Coffee", "price": 125.55, "available": True, "active": True}
        self.db = SimpleNamespace(menu_items=SimpleNamespace(find_one=AsyncMock(return_value=self.item)),
                                  catalogs=SimpleNamespace(find_one=AsyncMock(return_value={"active": True})))
        self.dbpatch = patch.object(h, "db", self.db)
        self.dbpatch.start()
        self.addCleanup(self.dbpatch.stop)

    def body(self, **kwargs):
        return h.ServiceIn(**{"kind": "order", "request_key": "test-request-key-123", "name": "Guest", "phone": "1234567890", "items": [{"item_id": str(self.item["_id"]), "quantity": 2}], **kwargs})

    def room_body(self, **kwargs):
        arrival = core.now().date() + timedelta(days=2)
        self.item.update(service_kind="room", max_guests=4, price=7500)
        return self.body(**{"kind": "room", "items": [{"item_id": str(self.item["_id"]), "quantity": 1}], "check_in": arrival, "check_out": arrival + timedelta(days=3), "guests": 3, **kwargs})

    async def test_prices_are_calculated_from_store_items(self):
        lines, total, _ = await h.price_lines(self.store, self.body())
        self.assertEqual(total, 251.10)
        self.assertEqual(lines[0]["unit_price"], 125.55)
        query = self.db.menu_items.find_one.call_args.args[0]
        self.assertEqual(query["store_id"], self.store["_id"])
        self.assertTrue(query["active"] and query["available"])

    async def test_discount_and_decimal_rounding(self):
        self.item.update(discount_price=100.125)
        _, total, _ = await h.price_lines(self.store, self.body())
        self.assertEqual(total, 200.26)

    async def test_variant_required_and_priced_on_server(self):
        self.item["variants"] = [{"name": "Large", "price": 150}]
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body())
        body = self.body(items=[{"item_id": str(self.item["_id"]), "quantity": 2, "variant": "Large"}])
        self.assertEqual((await h.price_lines(self.store, body))[1], 300)

    async def test_removed_variant_rejected(self):
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body(items=[{"item_id": str(self.item["_id"]), "quantity": 1, "variant": "Removed"}]))

    async def test_other_store_or_unavailable_item_rejected(self):
        self.db.menu_items.find_one.return_value = None
        with self.assertRaises(HTTPException) as caught:
            await h.price_lines(self.store, self.body())
        self.assertEqual(caught.exception.status_code, 422)

    async def test_hidden_catalog_rejected(self):
        self.item["catalog_id"] = ObjectId()
        self.db.catalogs.find_one.return_value = None
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body())

    async def test_room_estimate_multiplies_nights(self):
        lines, total, nights = await h.price_lines(self.store, self.room_body())
        self.assertEqual((total, nights), (22500, 3))
        self.assertEqual(lines[0]["subtotal"], 22500)

    async def test_room_capacity_enforced(self):
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.room_body(guests=5))

    async def test_invalid_stay_rejected(self):
        arrival = core.now().date() + timedelta(days=2)
        for departure in (arrival, arrival - timedelta(days=1), arrival + timedelta(days=91)):
            with self.assertRaises(HTTPException):
                await h.price_lines(self.store, self.room_body(check_out=departure))

    async def test_room_cannot_be_ordered_as_food(self):
        self.item["service_kind"] = "room"
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body())

    async def test_menu_only_blocks_both_services(self):
        self.store["features"] = {"menu_catalog": True}
        for kind in ("order", "room"):
            with self.assertRaises(HTTPException):
                h.public_enabled(self.store, kind)

    async def test_create_lock_blocks_customer_submission(self):
        self.store["action_permissions"] = {"orders": {"create": False}}
        with self.assertRaises(HTTPException):
            h.public_enabled(self.store, "order")
        h.public_enabled(self.store, "room")

    async def test_staff_requires_explicit_service_assignment(self):
        member = {"role": "staff", "service_permissions": {"orders": False}}
        mockdb = SimpleNamespace(store_memberships=SimpleNamespace(find_one=AsyncMock(return_value=member)))
        with patch.object(core, "db", mockdb), patch.object(core, "store_access", AsyncMock(return_value=self.store)):
            user = {"_id": ObjectId(), "role": "store_admin"}
            with self.assertRaises(HTTPException):
                await core.authorize(str(self.store["_id"]), user, "orders", "manage")
            perms = await core.effective_perms(self.store, user)
            self.assertFalse(perms["perms"]["orders"]["view"])
            member["service_permissions"]["orders"] = True
            await core.authorize(str(self.store["_id"]), user, "orders", "manage")
            self.store["action_permissions"] = {"orders": {"manage": False}}
            with self.assertRaises(HTTPException):
                await core.authorize(str(self.store["_id"]), user, "orders", "manage")

    async def test_stale_staff_update_returns_conflict(self):
        doc = {"kind": "order", "status": "requested"}
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=doc), find_one_and_update=AsyncMock(return_value=None))
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)):
            with self.assertRaises(HTTPException) as caught:
                await h.update_request(str(self.store["_id"]), str(ObjectId()), h.StatusIn(status="accepted", version=1), None, {"email": "staff@example.com"})
            self.assertEqual(caught.exception.status_code, 409)

    async def test_completed_requests_cannot_be_reopened(self):
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value={"kind": "order", "status": "delivered"}))
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)):
            with self.assertRaises(HTTPException):
                await h.update_request(str(self.store["_id"]), str(ObjectId()), h.StatusIn(status="cancelled", version=1), None, {"email": "staff@example.com"})

    async def test_idempotent_retry_returns_existing_request(self):
        existing = {"number": "ORD-00001", "request_key": "test-request-key-123"}
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=existing))
        with patch.object(h, "live_store", AsyncMock(return_value=self.store)):
            result = await h.create_request("test-store", self.body(), None)
        self.assertEqual(result["number"], "ORD-00001")
        self.db.menu_items.find_one.assert_not_awaited()

    async def test_live_stream_bypasses_gzip_buffering(self):
        perms = {"perms": {"orders": {"view": True}, "room_bookings": {"view": False}}}
        with patch.object(core, "store_access", AsyncMock(return_value=self.store)), patch.object(h, "effective_perms", AsyncMock(return_value=perms)):
            response = await h.service_stream(str(self.store["_id"]), None, {"role": "store_admin"})
        self.assertEqual(response.headers["content-encoding"], "identity")
        self.assertEqual(response.headers["x-accel-buffering"], "no")
        self.assertIn("text/event-stream", response.headers["content-type"])

    async def test_live_stream_requires_service_visibility(self):
        perms = {"perms": {"orders": {"view": False}, "room_bookings": {"view": False}}}
        with patch.object(core, "store_access", AsyncMock(return_value=self.store)), patch.object(h, "effective_perms", AsyncMock(return_value=perms)):
            with self.assertRaises(HTTPException) as caught:
                await h.service_stream(str(self.store["_id"]), None, {"role": "store_admin"})
        self.assertEqual(caught.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
