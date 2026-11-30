"""Offline security and integration tests for the hospitality upgrade."""
import os
import sys
import unittest
import hashlib
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "hospitality_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
import core
import routes_hospitality as h
import store_customers as c
import routes_auth as auth


class UpgradeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.sid, self.rid = ObjectId(), ObjectId()
        self.store = {"_id": self.sid}
        self.row = {"_id": self.rid, "store_id": self.sid, "kind": "order", "status": "preparing", "version": 2, "total": 100, "paid_amount": 80}
        self.db = SimpleNamespace(service_requests=SimpleNamespace(find_one=AsyncMock(return_value=self.row), find_one_and_update=AsyncMock(return_value={**self.row, "status": "cancelled", "version": 3})))
        self.user = {"_id": ObjectId(), "email": "guest@example.com", "role": "customer"}

    async def cancel(self, row=None, updated=True):
        self.db.service_requests.find_one.return_value = self.row if row is None else row
        self.db.service_requests.find_one_and_update.return_value = {**self.row, "status": "cancelled"} if updated else None
        with patch.object(h, "db", self.db), patch.object(h, "live_store", AsyncMock(return_value=self.store)), patch.object(h, "client_ip", return_value="test"), patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "audit", AsyncMock()):
            return await h.cancel_customer_request("store", "private-receipt", h.CustomerCancelIn(version=2, reason="Plans changed"), None)

    async def test_cancellation_scopes_token_store_status_and_version_without_billing_changes(self):
        result = await self.cancel()
        query, update = self.db.service_requests.find_one_and_update.call_args.args
        self.assertEqual(query, {"store_id": self.sid, "receipt_token": "private-receipt", "version": 2, "status": "preparing"})
        self.assertEqual(set(update["$set"]), {"status", "updated_at", "cancelled_by"})
        self.assertEqual(update["$set"]["cancelled_by"], "customer")
        self.assertEqual(update["$push"]["history"]["actor_type"], "customer")
        self.assertEqual(result["paid_amount"], 80)

    async def test_stale_cancellation_is_conflict(self):
        with self.assertRaises(HTTPException) as exc:
            await self.cancel(updated=False)
        self.assertEqual(exc.exception.status_code, 409)

    async def test_cancel_rejects_terminal_orders_and_room_checkin(self):
        for kind, status in [("order", "delivered"), ("order", "cancelled"), ("room", "checked_in"), ("room", "completed"), ("room", "declined")]:
            self.db.service_requests.find_one_and_update.reset_mock()
            with self.assertRaises(HTTPException):
                await self.cancel({**self.row, "kind": kind, "status": status})
            self.db.service_requests.find_one_and_update.assert_not_awaited()

    async def test_wrong_store_or_receipt_has_no_cancellation(self):
        with patch.object(h, "db", self.db), patch.object(h, "live_store", AsyncMock(return_value=self.store)), patch.object(h, "client_ip", return_value="test"), patch.object(h, "rate_limit", AsyncMock()):
            self.db.service_requests.find_one.return_value = None
            with self.assertRaises(HTTPException) as exc:
                await h.cancel_customer_request("store", "other-receipt", h.CustomerCancelIn(version=2), None)
        self.assertEqual(exc.exception.status_code, 404)
        self.db.service_requests.find_one_and_update.assert_not_awaited()

    async def test_tracking_does_not_use_public_table_or_phone_as_identity(self):
        body = h.TrackingIn(visit_token="a" * 64, receipt_tokens=["private-receipt"])
        with patch.object(h, "optional_user", AsyncMock(return_value=self.user)):
            scope = await h.tracking_scope(self.store, body, None)
        self.assertEqual(scope["store_id"], self.sid)
        self.assertEqual(scope["$or"][0], {"customer_id": self.user["_id"]})
        self.assertEqual(scope["$or"][1], {"visit_hash": hashlib.sha256(("a" * 64).encode()).hexdigest()})
        self.assertNotIn("table", str(scope))
        self.assertNotIn("phone", str(scope))

    async def test_tracking_requires_real_ownership_credential(self):
        with patch.object(h, "optional_user", AsyncMock(return_value=None)):
            with self.assertRaises(HTTPException):
                await h.tracking_scope(self.store, h.TrackingIn(), None)

    def test_receipt_redacts_visit_and_account_identifiers(self):
        public = h.customer_receipt({**self.row, "visit_hash": "secret", "customer_id": self.user["_id"], "store_customer_id": ObjectId(), "request_key": "retry-key", "receipt_token": "receipt"})
        for field in ("visit_hash", "customer_id", "store_customer_id", "request_key"):
            self.assertNotIn(field, public)
        self.assertEqual(public["receipt_token"], "receipt")

    async def test_duplicate_item_lines_cannot_bypass_quantity_limit(self):
        body = h.ServiceIn(kind="order", name="Guest", phone="1234567890", request_key="request-key-123456", items=[{"item_id": str(ObjectId()), "quantity": 30}] * 2)
        item = {"name": "Tea", "price": 10}
        with patch.object(h, "db", SimpleNamespace(menu_items=SimpleNamespace(find_one=AsyncMock(return_value={**item, "_id": ObjectId()})))):
            with self.assertRaises(HTTPException) as exc:
                await h.price_lines(self.store, body)
        self.assertEqual(exc.exception.status_code, 422)

    async def test_staff_customer_grants_default_denied_and_super_locks_override(self):
        membership = {"role": "staff", "service_permissions": {}}
        mockdb = SimpleNamespace(store_memberships=SimpleNamespace(find_one=AsyncMock(return_value=membership)))
        user = {"_id": ObjectId(), "role": "store_admin"}
        with patch.object(core, "db", mockdb), patch.object(core, "store_access", AsyncMock(return_value=self.store)):
            for action in ("view", "create", "edit"):
                with self.assertRaises(HTTPException):
                    await core.authorize(str(self.sid), user, "customers", action)
            membership["service_permissions"] = {"customers_view": True, "customers_create": True}
            await core.authorize(str(self.sid), user, "customers", "view")
            await core.authorize(str(self.sid), user, "customers", "create")
            perms = await core.effective_perms(self.store, user)
            self.assertFalse(perms["perms"]["customers"]["edit"])
            self.store["action_permissions"] = {"customers": {"view": False}}
            with self.assertRaises(HTTPException):
                await core.authorize(str(self.sid), user, "customers")

    async def test_contact_edit_never_changes_historical_requests(self):
        contacts = SimpleNamespace(find_one=AsyncMock(return_value={"name": "Old"}), find_one_and_update=AsyncMock(return_value={"name": "Old"}))
        with patch.object(c, "db", SimpleNamespace(store_customers=contacts)), patch.object(c, "authorize", AsyncMock(return_value=self.store)), patch.object(c, "audit", AsyncMock()):
            await c.edit_contact(str(self.sid), str(ObjectId()), c.ContactIn(name="New", phone="1234567890", version=4), None, self.user)
        query = contacts.find_one_and_update.call_args.args[0]
        self.assertEqual(query["store_id"], self.sid)
        self.assertEqual(query["version"], 4)

    async def test_contact_edit_checks_permission_before_reading_contact(self):
        with patch.object(c, "authorize", AsyncMock(side_effect=HTTPException(403, "Denied"))), patch.object(c, "db", SimpleNamespace()):
            with self.assertRaises(HTTPException):
                await c.edit_contact(str(self.sid), str(ObjectId()), c.ContactIn(name="New", phone="1234567890"), None, self.user)

    async def test_service_contacts_do_not_merge_guests_by_phone(self):
        collection = SimpleNamespace(find_one=AsyncMock(return_value=None), find_one_and_update=AsyncMock(return_value={"_id": ObjectId(), "active": True}))
        body = SimpleNamespace(name="Guest", phone="1234567890", email=None)
        with patch.object(c, "db", SimpleNamespace(store_customers=collection)), patch.object(c, "audit", AsyncMock()):
            await c.service_contact(self.store, body, None, "visit-one")
            first = collection.find_one_and_update.call_args.args[0]
            await c.service_contact(self.store, body, None, "visit-two")
            second = collection.find_one_and_update.call_args.args[0]
        self.assertNotEqual(first["identity_key"], second["identity_key"])
        self.assertEqual(first["store_id"], self.sid)

    async def test_disabled_store_contact_blocks_submission(self):
        collection = SimpleNamespace(find_one=AsyncMock(return_value={"active": False}), find_one_and_update=AsyncMock())
        with patch.object(c, "db", SimpleNamespace(store_customers=collection)):
            with self.assertRaises(HTTPException):
                await c.service_contact(self.store, SimpleNamespace(), self.user, None)
        collection.find_one_and_update.assert_not_awaited()

    async def test_customer_self_deletion_is_replaced_with_assistance(self):
        with self.assertRaises(HTTPException) as exc:
            await auth.delete_account(self.user)
        self.assertEqual(exc.exception.status_code, 409)

    async def test_account_anonymization_keeps_financial_records(self):
        mockdb = SimpleNamespace(users=SimpleNamespace(find_one=AsyncMock(return_value=self.user), update_one=AsyncMock()), store_customers=SimpleNamespace(update_many=AsyncMock()), customer_prefs=SimpleNamespace(update_many=AsyncMock()))
        with patch.object(c, "db", mockdb), patch.object(c, "audit", AsyncMock()):
            await c.account_action(str(self.user["_id"]), c.AccountActionIn(action="anonymize", reason="Reviewed privacy request"), None, {"role": "super_admin"})
        updates = mockdb.users.update_one.call_args.args[1]
        self.assertFalse(updates["$set"]["active"])
        self.assertEqual(updates["$inc"]["token_version"], 1)

    async def test_anonymized_accounts_cannot_be_reactivated(self):
        with patch.object(c, "db", SimpleNamespace(users=SimpleNamespace(find_one=AsyncMock(return_value={"anonymized_at": core.now()})))):
            with self.assertRaises(HTTPException):
                await c.account_action(str(self.user["_id"]), c.AccountActionIn(action="reactivate", reason="Review complete"), None, {})

    async def test_customer_stream_distinguishes_expired_sessions_for_safe_refresh(self):
        request = SimpleNamespace(is_disconnected=AsyncMock(return_value=False))
        with patch.object(h, "live_store", AsyncMock(return_value=self.store)), patch.object(h, "tracking_scope", AsyncMock(side_effect=[{"store_id": self.sid}, HTTPException(401, "Expired")])), patch.object(h, "rate_limit", AsyncMock()), patch.object(h, "client_ip", return_value="test"):
            response = await h.tracking_stream("store", h.TrackingIn(visit_token="a" * 64), request)
            self.assertIn("session_expired", await anext(response.body_iterator))
        self.assertEqual(response.headers["content-encoding"], "identity")


class HttpAuthorizationTests(unittest.TestCase):
    def test_super_directory_rejects_store_and_customer_accounts(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        for role in ("store_admin", "customer"):
            app = FastAPI()
            app.include_router(c.router)
            app.dependency_overrides[core.current_user] = lambda: {"_id": ObjectId(), "role": role}
            with TestClient(app) as client:
                self.assertEqual(client.get("/api/super/customer-contacts").status_code, 403)
                self.assertEqual(client.get("/api/super/account-assistance").status_code, 403)

    def test_customer_cannot_use_admin_contact_endpoint(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        app = FastAPI()
        app.include_router(c.router)
        app.dependency_overrides[core.current_user] = lambda: {"_id": ObjectId(), "role": "customer"}
        with patch.object(core, "store_access", AsyncMock(side_effect=HTTPException(403, "No store membership"))):
            with TestClient(app) as client:
                self.assertEqual(client.get(f"/api/stores/{ObjectId()}/customer-contacts").status_code, 403)

    def test_phone_validation_is_consistent_for_profiles_orders_and_contacts(self):
        self.assertEqual(core.normalize_phone("+91 (98765) 43210"), "919876543210")
        for phone in ("abcdefghi", "phone123456", "123", "+" + "1" * 21):
            with self.assertRaises(ValidationError):
                auth.ProfileIn(name="Customer", phone=phone)
            with self.assertRaises(HTTPException):
                c.contact_values("Customer", phone)
