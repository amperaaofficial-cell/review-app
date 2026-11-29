"""Offline coverage for operational ordering switches and their authorization boundary."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "ordering_control_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI, HTTPException, Response
from fastapi.testclient import TestClient
from pydantic import ValidationError
import core
import routes_hospitality as h
import routes_v3_store as qr_admin
from ordering_policy import service_flags


class Cursor:
    def __init__(self, rows): self.rows = rows
    def sort(self, *args): return self
    def limit(self, *args): return self
    async def to_list(self, *args): return self.rows


class OrderingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.sid, self.qid = ObjectId(), ObjectId()
        self.store = {"_id": self.sid, "features": {"menu_catalog": True, "ordering": True, "room_bookings": True, "qr_codes": True}}
        self.qr = {"_id": self.qid, "store_id": self.sid, "code": "TABLE123", "label": "Table 3", "kind": "table", "active": True}
        self.db = SimpleNamespace(qr_links=SimpleNamespace(find_one=AsyncMock(return_value=self.qr),
            find=Mock(return_value=Cursor([self.qr])), update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1))),
            stores=SimpleNamespace(update_one=AsyncMock()),
            service_requests=SimpleNamespace(find_one=AsyncMock(return_value=None), insert_one=AsyncMock()))
        self.patchers = [patch.object(h, "db", self.db), patch.object(h, "live_store", AsyncMock(return_value=self.store))]
        for p in self.patchers: p.start(); self.addCleanup(p.stop)
        customer = {"_id": ObjectId(), "role": "customer", "email": "guest@example.com"}
        authpatch = patch.object(h, "optional_user", AsyncMock(return_value=customer))
        authpatch.start(); self.addCleanup(authpatch.stop)
        contactpatch = patch("store_customers.service_contact", AsyncMock(return_value={"_id": ObjectId()}))
        contactpatch.start(); self.addCleanup(contactpatch.stop)


    def body(self, kind="order", code="TABLE123"):
        return h.ServiceIn(kind=kind, request_key="request-key-123456", name="Guest", phone="1234567890", qr_code=code,
                           items=[{"item_id": str(ObjectId()), "quantity": 1}])

    def test_legacy_defaults_and_feature_locks_survive_reopening(self):
        self.assertEqual(service_flags(self.store), {"order": True, "room": True})
        self.store["ordering_enabled"] = False
        self.assertEqual(service_flags(self.store), {"order": False, "room": False})
        self.store["ordering_enabled"] = True
        self.store["action_permissions"] = {"orders": {"create": False}}
        self.assertEqual(service_flags(self.store), {"order": False, "room": True})
        self.store["features"]["room_bookings"] = False
        self.assertEqual(service_flags(self.store), {"order": False, "room": False})

    async def test_global_pause_rejects_both_request_types_before_any_write(self):
        self.store["ordering_enabled"] = False
        for kind in ("order", "room"):
            with self.assertRaises(HTTPException) as exc:
                await h.create_request("store", self.body(kind=kind, code=""), None)
            self.assertEqual(exc.exception.status_code, 403)
        self.db.service_requests.find_one.assert_not_awaited()
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_paused_table_rejects_food_and_room_requests_with_its_context(self):
        self.qr["ordering_enabled"] = False
        with patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"):
            for kind in ("order", "room"):
                with self.assertRaises(HTTPException) as exc:
                    await h.create_request("store", self.body(kind=kind), None)
                self.assertEqual(exc.exception.status_code, 403)
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_live_availability_is_uncached_and_checks_store_scoped_table(self):
        response = Response()
        self.assertEqual(await h.service_availability("store", response, "table123"), {"order": True, "room": True})
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(self.db.qr_links.find_one.call_args.args[0], {"store_id": self.sid, "code": "TABLE123"})
        self.qr["ordering_enabled"] = False
        self.assertEqual(await h.service_availability("store", response, "TABLE123"), {"order": False, "room": False})
        self.assertEqual(await h.service_availability("store", response), {"order": True, "room": True})
        self.store["ordering_enabled"] = False
        self.assertEqual(await h.service_availability("store", response), {"order": False, "room": False})

    async def test_inactive_and_unknown_qrs_cannot_show_request_actions(self):
        self.qr["active"] = False
        self.assertEqual(await h.service_availability("store", Response(), "TABLE123"), {"order": False, "room": False})
        self.db.qr_links.find_one.return_value = None
        self.assertEqual(await h.service_availability("store", Response(), "other-store-code"), {"order": False, "room": False})

    async def test_non_table_qrs_do_not_turn_off_public_bookings(self):
        self.qr.update(kind="review", label="Reviews")
        self.assertEqual(await h.service_availability("store", Response(), "TABLE123"), {"order": True, "room": True})

    async def test_table_list_keeps_legacy_numbered_tables_and_pause_settings(self):
        self.qr.update(kind="store", label="table 3", ordering_enabled=False)
        self.db.qr_links.find.return_value = Cursor([self.qr, {**self.qr, "kind": "review"}])
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)):
            result = await h.ordering_controls(str(self.sid), {})
        self.assertTrue(result["ordering_enabled"])
        self.assertEqual(len(result["tables"]), 1)
        self.assertFalse(result["tables"][0]["ordering_enabled"])
        self.db.qr_links.find.assert_called_with({"store_id": self.sid})

    async def test_global_switch_changes_only_store_availability_and_is_audited(self):
        audit = AsyncMock()
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)) as auth, patch.object(h, "audit", audit):
            await h.set_ordering(str(self.sid), h.OrderingSwitchIn(enabled=False), None, {})
        auth.assert_awaited_with(str(self.sid), {}, "ordering_controls", "manage")
        query, update = self.db.stores.update_one.call_args.args
        self.assertEqual(query, {"_id": self.sid})
        self.assertEqual(set(update["$set"]), {"ordering_enabled", "updated_at"})
        self.assertFalse(update["$set"]["ordering_enabled"])
        self.db.qr_links.update_one.assert_not_awaited()
        audit.assert_awaited_once()

    async def test_table_switch_changes_only_ordering_flag_and_keeps_printed_qr(self):
        with patch.object(h, "authorize", AsyncMock(return_value=self.store)), patch.object(h, "audit", AsyncMock()):
            await h.set_table_ordering(str(self.sid), str(self.qid), h.OrderingSwitchIn(enabled=False), None, {})
        query, update = self.db.qr_links.update_one.call_args.args
        self.assertEqual(query, {"store_id": self.sid, "_id": self.qid})
        self.assertEqual(update, {"$set": {"ordering_enabled": False}})
        self.db.stores.update_one.assert_not_awaited()

    async def test_other_store_and_non_table_qrs_cannot_be_changed(self):
        for qr in (None, {**self.qr, "kind": "review"}):
            self.db.qr_links.find_one.return_value = qr
            with patch.object(h, "authorize", AsyncMock(return_value=self.store)):
                with self.assertRaises(HTTPException) as exc:
                    await h.set_table_ordering(str(self.sid), str(ObjectId()), h.OrderingSwitchIn(enabled=False), None, {})
            self.assertEqual(exc.exception.status_code, 404)
        self.db.qr_links.update_one.assert_not_awaited()

    async def test_editing_qr_destination_does_not_reenable_ordering(self):
        self.db.qr_links.find_one_and_update = AsyncMock(return_value=self.qr)
        with patch.object(qr_admin, "db", self.db), patch.object(qr_admin, "authorize", AsyncMock(return_value=self.store)), patch.object(qr_admin, "audit", AsyncMock()):
            await qr_admin.edit_qr(str(self.sid), str(self.qid), qr_admin.QrIn(label="Table 3", kind="table"), None, {})
        update = self.db.qr_links.find_one_and_update.call_args.args[1]["$set"]
        self.assertNotIn("ordering_enabled", update)
        self.assertNotIn("code", update)

    async def test_a_pause_during_pricing_stops_the_inflight_request(self):
        self.db.service_counters = SimpleNamespace(find_one_and_update=AsyncMock(return_value={"value": 1}))
        for scope in (self.store, self.qr):
            self.store["ordering_enabled"] = True
            self.qr["ordering_enabled"] = True
            async def close_while_pricing(*args):
                scope["ordering_enabled"] = False
                return [], 10, 1
            with patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"), patch.object(h, "price_lines", AsyncMock(side_effect=close_while_pricing)):
                with self.assertRaises(HTTPException) as exc:
                    await h.create_request("store", self.body(), None)
            self.assertEqual(exc.exception.status_code, 403)
        self.db.service_requests.insert_one.assert_not_awaited()

    async def test_reenabled_table_can_order_again_without_changing_its_qr(self):
        self.qr["ordering_enabled"] = True
        self.db.service_counters = SimpleNamespace(find_one_and_update=AsyncMock(return_value={"value": 1}))
        self.db.service_requests.insert_one.return_value = SimpleNamespace(inserted_id=ObjectId())
        with patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"), patch.object(h, "price_lines", AsyncMock(return_value=([], 10, 1))):
            result = await h.create_request("store", self.body(), None)
        self.assertEqual(result["status"], "requested")
        self.assertEqual(result["qr_code"], "TABLE123")
        self.assertEqual(result["table"], "Table 3")
        self.db.service_requests.insert_one.assert_awaited_once()

    def test_switch_requires_a_real_boolean(self):
        for value in ("false", "true", 0, 1, None):
            with self.assertRaises(ValidationError): h.OrderingSwitchIn(enabled=value)

    async def test_existing_receipts_are_available_while_store_is_paused(self):
        self.store["ordering_enabled"] = False
        self.db.service_requests.find_one.return_value = {"_id": ObjectId(), "kind": "order", "receipt_token": "private-token", "status": "accepted"}
        result = await h.receipt("store", "private-token")
        self.assertEqual(result["status"], "accepted")
        self.db.service_requests.insert_one.assert_not_awaited()


class OrderingAuthorizationTests(unittest.TestCase):
    def check_access(self, role, member_role="owner", grants=None, membership=True, locks=None, expired=False):
        sid = ObjectId()
        store = {"_id": sid, "features": {"menu_catalog": True}, "action_permissions": locks or {}}
        if expired: store["subscription"] = {"status": "expired"}
        user = {"_id": ObjectId(), "role": role, "email": "operator@example.com"}
        db = SimpleNamespace(stores=SimpleNamespace(find=Mock(return_value=Cursor([store])), update_one=AsyncMock()),
            store_memberships=SimpleNamespace(count_documents=AsyncMock(return_value=int(membership)),
                find_one=AsyncMock(return_value={"role": member_role, "service_permissions": grants or {}})),
            qr_links=SimpleNamespace(find=Mock(return_value=Cursor([]))))
        app = FastAPI(); app.include_router(h.router)
        app.dependency_overrides[core.current_user] = lambda: user
        with patch.object(core, "db", db), patch.object(h, "db", db), patch.object(h, "audit", AsyncMock()):
            with TestClient(app) as client:
                view = client.get(f"/api/stores/{sid}/ordering-controls")
                change = client.patch(f"/api/stores/{sid}/ordering-controls", json={"enabled": False})
        return view.status_code, change.status_code, db.stores.update_one.await_count

    def test_owner_and_super_admin_can_manage(self):
        for role in ("store_admin", "super_admin"):
            self.assertEqual(self.check_access(role), (200, 200, 1))

    def test_staff_requires_separate_explicit_grant(self):
        self.assertEqual(self.check_access("store_admin", "staff", {"orders": True}), (403, 403, 0))
        self.assertEqual(self.check_access("store_admin", "staff", {"ordering_controls": True}), (200, 200, 1))

    def test_super_admin_manage_lock_preserves_staff_view_access(self):
        self.assertEqual(self.check_access("store_admin", "staff", {"ordering_controls": True}, locks={"ordering_controls": {"manage": False}}), (200, 403, 0))

    def test_customer_and_other_store_admin_cannot_read_or_change_controls(self):
        self.assertEqual(self.check_access("customer"), (403, 403, 0))
        self.assertEqual(self.check_access("store_admin", membership=False), (403, 403, 0))

    def test_expired_store_remains_read_only(self):
        self.assertEqual(self.check_access("store_admin", expired=True), (200, 403, 0))
