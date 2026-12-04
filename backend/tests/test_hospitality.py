"""Offline tests for service pricing, tenant boundaries and permission enforcement."""
import os
import sys
import unittest
from pathlib import Path
from datetime import timedelta, datetime, timezone, date
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "hospitality_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bson import ObjectId
from fastapi import HTTPException
import core
import routes_hospitality as h
from item_services import item_service_kind
from service_reporting import report_dates, report_pipeline
from pydantic import ValidationError


class HospitalityTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = {"_id": ObjectId(), "features": {"menu_catalog": True, "ordering": True, "room_bookings": True}, "timezone": "Asia/Kolkata"}
        self.item = {"_id": ObjectId(), "store_id": self.store["_id"], "name": "Coffee", "price": 125.55, "available": True, "active": True}
        self.available_items = [self.item]
        self.catalogs_active = True
        self.db = SimpleNamespace(
            menu_items=SimpleNamespace(find=Mock(side_effect=lambda *args: SimpleNamespace(to_list=AsyncMock(side_effect=lambda limit: self.available_items)))),
            catalogs=SimpleNamespace(find=Mock(side_effect=lambda scope, *args: SimpleNamespace(to_list=AsyncMock(return_value=[{"_id": value} for value in scope["_id"]["$in"]] if self.catalogs_active else [])))))
        self.dbpatch = patch.object(h, "db", self.db)
        self.dbpatch.start()
        self.addCleanup(self.dbpatch.stop)
        self.customer = {"_id": ObjectId(), "role": "customer", "email": "guest@example.com"}
        authpatch = patch.object(h, "optional_user", AsyncMock(return_value=self.customer))
        authpatch.start(); self.addCleanup(authpatch.stop)
        contactpatch = patch("store_customers.service_contact", AsyncMock(return_value={"_id": ObjectId()}))
        contactpatch.start(); self.addCleanup(contactpatch.stop)


    def body(self, **kwargs):
        return h.ServiceIn(**{"kind": "order", "request_key": "test-request-key-123", "name": "Guest", "phone": "1234567890", "items": [{"item_id": str(self.item["_id"]), "quantity": 2}], **kwargs})

    def room_body(self, **kwargs):
        arrival = core.now().date() + timedelta(days=2)
        self.item.update(service_kind="room", max_guests=4, price=7500)
        return self.body(**{"kind": "room", "items": [{"item_id": str(self.item["_id"]), "quantity": 1}], "check_in": arrival, "check_out": arrival + timedelta(days=3), "guests": 3, **kwargs})

    async def test_prices_are_calculated_from_store_items(self):
        self.item["images"] = [{"url": "https://example.com/coffee.jpg"}]
        lines, total, _ = await h.price_lines(self.store, self.body())
        self.assertEqual(total, 251.10)
        self.assertEqual(lines[0]["unit_price"], 125.55)
        self.assertEqual(lines[0]["image_url"], "https://example.com/coffee.jpg")
        query = self.db.menu_items.find.call_args.args[0]
        self.assertEqual(query["store_id"], self.store["_id"])
        self.assertTrue(query["active"] and query["available"])

    async def test_many_item_lines_use_one_item_and_one_catalog_read(self):
        catalog = ObjectId()
        self.available_items = [{**self.item, "_id": ObjectId(), "price": value, "catalog_id": catalog} for value in (1, 2, 3)]
        body = self.body(items=[{"item_id": str(item["_id"]), "quantity": 1} for item in self.available_items])
        lines, total, _ = await h.price_lines(self.store, body)
        self.assertEqual((len(lines), total), (3, 6))
        self.db.menu_items.find.assert_called_once()
        self.db.catalogs.find.assert_called_once()

    async def test_existing_requests_use_current_catalog_images_in_one_scoped_query(self):
        rows = [{"items": [{"item_id": str(self.item["_id"]), "name": "Coffee"}]}]
        cursor = SimpleNamespace(to_list=AsyncMock(return_value=[{**self.item, "image_url": "https://example.com/new-cover.jpg"}]))
        self.db.menu_items.find = unittest.mock.Mock(return_value=cursor)
        await h.attach_service_images(rows, self.store["_id"])
        self.assertEqual(rows[0]["items"][0]["image_url"], "https://example.com/new-cover.jpg")
        self.assertEqual(self.db.menu_items.find.call_args.args[0], {"store_id": self.store["_id"], "_id": {"$in": [self.item["_id"]]}})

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
        self.available_items = []
        with self.assertRaises(HTTPException) as caught:
            await h.price_lines(self.store, self.body())
        self.assertEqual(caught.exception.status_code, 422)

    async def test_hidden_catalog_rejected(self):
        self.item["catalog_id"] = ObjectId()
        self.catalogs_active = False
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body())

    async def test_room_estimate_multiplies_nights(self):
        lines, total, nights = await h.price_lines(self.store, self.room_body())
        self.assertEqual((total, nights), (22500, 3))
        self.assertEqual(lines[0]["subtotal"], 22500)

    async def test_legacy_room_uses_booking_pricing(self):
        body = self.room_body()
        self.item.pop("service_kind")
        self.item.update(name="Deluxe Room King Bed", duration="1 night")
        self.assertEqual(item_service_kind(self.item), "room")
        self.assertEqual((await h.price_lines(self.store, body))[1], 22500)
        with self.assertRaises(HTTPException):
            await h.price_lines(self.store, self.body())

    async def test_legacy_detection_preserves_food_and_explicit_choices(self):
        self.assertEqual(item_service_kind(self.item), "menu")
        self.assertEqual(item_service_kind({"name": "Room service sandwich", "duration": "15 minutes"}), "menu")
        for kind in ("menu", "room", "display"):
            self.assertEqual(item_service_kind({"name": "Deluxe Suite", "duration": "1 night", "service_kind": kind}), kind)

    async def test_room_request_without_qr_creates_receipt(self):
        body = self.room_body()
        self.store["features"]["qr_codes"] = False
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=None),
                                                  insert_one=AsyncMock(return_value=SimpleNamespace(inserted_id=ObjectId())))
        self.db.service_counters = SimpleNamespace(find_one_and_update=AsyncMock(return_value={"value": 1}))
        with patch.object(h, "live_store", AsyncMock(return_value=self.store)), \
             patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"), \
             patch.object(h, "table_context", AsyncMock()) as table:
            result = await h.create_request("test-store", body, None)
        table.assert_not_awaited()
        self.assertEqual(result["kind"], "room")
        self.assertEqual(result["status"], "requested")
        self.assertEqual(result["total"], 22500)
        self.assertEqual(result["qr_code"], "")
        self.assertIsNone(result["table"])
        self.assertTrue(result["receipt_token"])

    async def test_food_order_without_valid_qr_is_rejected(self):
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=None), insert_one=AsyncMock())
        self.db.qr_links = SimpleNamespace(find_one=AsyncMock(return_value=None))
        with patch.object(h, "live_store", AsyncMock(return_value=self.store)), \
             patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"):
            with self.assertRaises(HTTPException) as caught:
                await h.create_request("test-store", self.body(), None)
        self.assertEqual(caught.exception.status_code, 404)
        self.db.service_requests.insert_one.assert_not_awaited()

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
        self.db.menu_items.find.assert_not_called()

    def billing_doc(self, **values):
        return {"kind": "room", "status": "confirmed", "total": 15000, "paid_amount": 2000, "version": 2, **values}

    async def billing_call(self, doc, body, updated=True):
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=doc),
            find_one_and_update=AsyncMock(return_value=doc if updated else None))
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)), patch.object(h, "audit", AsyncMock()):
            await h.update_billing(str(self.store["_id"]), str(ObjectId()), body, None, {"email": "owner@example.com"})
        return self.db.service_requests.find_one_and_update.call_args

    async def test_room_negotiated_charge_retains_original_and_audits_payment(self):
        call = await self.billing_call(self.billing_doc(), h.BillingIn(version=2, total="12500.50", paid_amount="10000", note="Agreed discount and cash received"))
        query, updates = call.args
        self.assertEqual(query["store_id"], self.store["_id"])
        self.assertEqual(query["version"], 2)
        self.assertEqual(updates["$set"]["original_total"], 15000)
        self.assertEqual(updates["$set"]["total"], 12500.50)
        self.assertEqual(updates["$set"]["paid_amount"], 10000)
        self.assertEqual(updates["$inc"]["version"], 1)
        self.assertEqual(updates["$push"]["history"]["changes"]["total"], {"before": 15000, "after": 12500.50})

    async def test_later_room_edits_keep_first_quote(self):
        call = await self.billing_call(self.billing_doc(original_total=18000), h.BillingIn(version=2, total=12000, note="Negotiated rate"))
        self.assertEqual(call.args[1]["$set"]["original_total"], 18000)

    async def test_food_amount_is_fixed_but_payment_can_be_recorded(self):
        doc = self.billing_doc(kind="order", status="accepted")
        with self.assertRaises(HTTPException) as caught:
            await self.billing_call(doc, h.BillingIn(version=2, total=12000, note="Attempted food discount"))
        self.assertEqual(caught.exception.status_code, 409)
        call = await self.billing_call(doc, h.BillingIn(version=2, paid_amount=1000, note="Payment received"))
        self.assertNotIn("total", call.args[1]["$set"])

    async def test_requested_room_cannot_have_charge_or_payment_changed(self):
        for values in ({"total": 1000}, {"paid_amount": 1000}):
            with self.assertRaises(HTTPException):
                await self.billing_call(self.billing_doc(status="requested"), h.BillingIn(version=2, note="Not confirmed", **values))

    async def test_cancelled_room_can_record_refund_without_rewriting_quote(self):
        call = await self.billing_call(self.billing_doc(status="cancelled"), h.BillingIn(version=2, paid_amount=0, note="Cash refund issued"))
        self.assertEqual(call.args[1]["$push"]["history"]["changes"]["paid_amount"], {"before": 2000, "after": 0})
        self.assertNotIn("total", call.args[1]["$set"])

    async def test_stale_billing_edit_fails(self):
        with self.assertRaises(HTTPException) as caught:
            await self.billing_call(self.billing_doc(), h.BillingIn(version=1, total=1000, note="Discount agreed"), updated=False)
        self.assertEqual(caught.exception.status_code, 409)

    async def test_billing_requires_manage_permission(self):
        self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value=self.billing_doc()), find_one_and_update=AsyncMock())
        with patch.object(h, "authorize", AsyncMock(side_effect=HTTPException(403, "No permission"))):
            with self.assertRaises(HTTPException) as caught:
                await h.update_billing(str(self.store["_id"]), str(ObjectId()), h.BillingIn(version=2, total=1000, note="Discount agreed"), None, {})
        self.assertEqual(caught.exception.status_code, 403)
        self.db.service_requests.find_one_and_update.assert_not_awaited()

    def test_invalid_money_is_rejected(self):
        for value in ("NaN", "Infinity", "-1", "1.001", "10000000000"):
            with self.assertRaises(ValidationError):
                h.BillingIn(version=1, total=value, note="Invalid amount")

    async def test_both_services_allow_cancellation_after_confirmation(self):
        for kind, status in (("room", "confirmed"), ("order", "accepted")):
            self.db.service_requests = SimpleNamespace(find_one=AsyncMock(return_value={"kind": kind, "status": status}), find_one_and_update=AsyncMock(return_value={"status": "cancelled"}))
            with patch.object(h, "authorize", AsyncMock()), patch.object(h, "audit", AsyncMock()):
                await h.update_request(str(self.store["_id"]), str(ObjectId()), h.StatusIn(status="cancelled", version=1), None, {"email": "owner@example.com"})
            self.assertEqual(self.db.service_requests.find_one_and_update.call_args.args[1]["$set"]["status"], "cancelled")

    def test_report_dates_use_store_timezone(self):
        clock = datetime(2026, 11, 27, 20, 0, tzinfo=timezone.utc)
        scope, start, end = report_dates(self.store, "today", clock=clock)
        self.assertEqual((start, end), ("2026-11-28", "2026-11-28"))
        self.assertEqual(scope["created_at"]["$gte"], datetime(2026, 11, 27, 18, 30, tzinfo=timezone.utc))
        self.assertEqual(scope["created_at"]["$lt"], datetime(2026, 11, 28, 18, 30, tzinfo=timezone.utc))
        self.assertEqual(report_dates(self.store, "7d", clock=clock)[1:], ("2026-11-22", "2026-11-28"))
        self.assertEqual(report_dates(self.store, "month", clock=clock)[1:], ("2026-11-01", "2026-11-28"))
        self.assertEqual(report_dates(self.store, "all")[0], {})

    def test_custom_report_validation(self):
        self.assertEqual(report_dates(self.store, "custom", date(2026, 1, 1), date(2026, 1, 31))[1:], ("2026-01-01", "2026-01-31"))
        for start, end in ((None, None), (date(2026, 2, 1), date(2026, 1, 1)), (date(2025, 1, 1), date(2026, 2, 1))):
            with self.assertRaises(HTTPException):
                report_dates(self.store, "custom", start, end)

    def test_report_paginates_rows_after_full_scope_aggregation(self):
        scope = {"store_id": self.store["_id"], "kind": "room"}
        pipeline = report_pipeline(scope, "Asia/Kolkata", page=3, search="a.*", status="confirmed")
        self.assertEqual(pipeline[0]["$match"], scope)
        facets = pipeline[-1]["$facet"]
        self.assertNotIn({"$limit": 30}, facets["stats"])
        self.assertIn({"$skip": 40}, facets["items"])
        self.assertIn({"$limit": 20}, facets["items"])
        self.assertEqual(facets["items"][0]["$match"]["status"], "confirmed")
        self.assertEqual(facets["items"][0]["$match"]["$or"][0]["number"]["$regex"], r"a\.\*")
        self.assertEqual(facets["daily"][0]["$group"]["_id"]["$dateToString"]["timezone"], "Asia/Kolkata")

    async def test_report_scopes_store_kind_dates_and_hides_receipt_credentials(self):
        raw = {"items": [], "stats": [{"_id": "requested", "count": 401}], "daily": [], "matched": [{"count": 401}]}
        aggregate = SimpleNamespace(to_list=AsyncMock(return_value=[raw]))
        self.db.service_requests = SimpleNamespace(aggregate=lambda pipeline: aggregate)
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)) as auth:
            result = await h.service_report(str(self.store["_id"]), kind="room", period="7d", page=1, search="", status="all", user={})
        auth.assert_awaited_once_with(str(self.store["_id"]), {}, "room_bookings")
        self.assertEqual(result["matched"], 401)
        self.assertEqual(result["stats"][0]["count"], 401)

    def test_current_and_history_filter_before_pagination_without_changing_totals(self):
        scope = {"store_id": self.store["_id"], "kind": "order"}
        for group, operator in (("current", "$nin"), ("history", "$in")):
            facets = report_pipeline(scope, "Asia/Kolkata", page=2, status="preparing", group=group)[-1]["$facet"]
            match = facets["items"][0]["$match"]
            self.assertEqual(match["status"], "preparing")
            self.assertEqual(match["$and"], [{"status": {operator: ["delivered", "completed", "cancelled", "declined"]}}])
            self.assertEqual(facets["matched"][0]["$match"], match)
            self.assertEqual(facets["items"][2], {"$skip": 20})
            self.assertEqual(facets["stats"][0]["$group"]["_id"], "$status")

    async def test_live_stream_bypasses_gzip_buffering(self):
        perms = {"perms": {"orders": {"view": True}, "room_bookings": {"view": False}}}
        with patch.object(core, "store_access", AsyncMock(return_value=self.store)), patch.object(h, "effective_perms", AsyncMock(return_value=perms)):
            response = await h.service_stream(str(self.store["_id"]), None, {"role": "store_admin"})
        self.assertEqual(response.headers["content-encoding"], "identity")
        self.assertEqual(response.headers["x-accel-buffering"], "no")
        self.assertIn("text/event-stream", response.headers["content-type"])

    async def test_live_snapshot_identifies_cancellation_actor_without_exposing_history(self):
        rows = [
            {"status": "cancelled", "history": [{"status": "cancelled", "actor_type": "customer"}]},
            {"status": "cancelled", "history": [{"status": "cancelled", "actor": "Staff"}]},
            {"status": "cancelled", "cancelled_by": "customer"},
            {"status": "cancelled"},
        ]
        cursor = SimpleNamespace(to_list=AsyncMock(return_value=rows))
        cursor.sort = lambda *args: cursor
        cursor.limit = lambda *args: cursor
        self.db.service_requests = SimpleNamespace(find=lambda *args: cursor, aggregate=lambda *args: SimpleNamespace(to_list=AsyncMock(return_value=[])))
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)):
            result = await h.service_snapshot(str(self.store["_id"]), {}, "order", live=True)
        self.assertEqual([row["cancelled_by"] for row in result["items"]], ["customer", "operator", "customer", "operator"])
        self.assertTrue(all("history" not in row for row in result["items"]))

    async def test_live_stream_requires_service_visibility(self):
        perms = {"perms": {"orders": {"view": False}, "room_bookings": {"view": False}}}
        with patch.object(core, "store_access", AsyncMock(return_value=self.store)), patch.object(h, "effective_perms", AsyncMock(return_value=perms)):
            with self.assertRaises(HTTPException) as caught:
                await h.service_stream(str(self.store["_id"]), None, {"role": "store_admin"})
        self.assertEqual(caught.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
