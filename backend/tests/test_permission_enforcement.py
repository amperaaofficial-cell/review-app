"""Permission regressions with mocked storage; never connect to a hosted DB."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "permission_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
import core
import routes_store as legacy
import routes_v3_store as modules


def store_with(locks=None):
    return {"_id": ObjectId(), "features": {feature: True for feature in core.FEATURES},
            "owner_permissions": {key: True for key in core.OWNER_PERMS}, "action_permissions": locks or {}}


class PermissionPolicyTests(unittest.TestCase):
    def test_view_denial_blocks_every_action_for_every_module(self):
        for module in core.MODULES:
            store = store_with({module: {"view": False}})
            for action in core.ACTIONS:
                with self.subTest(module=module, action=action):
                    self.assertFalse(core.perm_allowed(store, "owner", module, action)[0])
                    self.assertTrue(core.perm_allowed(store, "super_admin", module, action)[0])

    def test_action_locks_preserve_view_and_other_actions(self):
        for module in core.MODULES:
            for action in core.ACTIONS[1:]:
                store = store_with({module: {action: False}})
                with self.subTest(module=module, action=action):
                    self.assertTrue(core.perm_allowed(store, "owner", module, "view")[0])
                    self.assertFalse(core.perm_allowed(store, "owner", module, action)[0])

    def test_old_profile_and_branding_locks_apply_to_combined_group(self):
        for module in ("profile", "branding"):
            for action in ("view", "edit"):
                store = store_with({module: {action: False}})
                for target in ("profile", "branding"):
                    self.assertFalse(core.perm_allowed(store, "owner", target, action)[0])

    def test_staff_cannot_read_owner_only_modules(self):
        store = store_with()
        for module in set(core.MODULES) - core.STAFF_MODULES:
            self.assertFalse(core.perm_allowed(store, "staff", module, "view")[0])


class PermissionRoutesTests(unittest.TestCase):
    def setUp(self):
        self.store = store_with()
        self.user = {"_id": ObjectId(), "role": "store_admin", "email": "owner@example.test"}
        app = FastAPI()
        app.include_router(legacy.router)
        app.include_router(modules.router)
        app.dependency_overrides[core.current_user] = lambda: self.user
        self.client = TestClient(app)
        self.db = SimpleNamespace(stores=SimpleNamespace(find_one_and_update=AsyncMock(return_value=self.store)))
        for patcher in (patch.object(core, "store_access", AsyncMock(side_effect=lambda *_: self.store)),
                        patch.object(core, "member_role", AsyncMock(return_value="owner")),
                        patch.object(legacy, "store_access", AsyncMock(side_effect=lambda *_: self.store)),
                        patch.object(legacy, "db", self.db), patch.object(legacy, "audit", AsyncMock())):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.addCleanup(self.client.close)

    def test_denied_views_return_403_before_reading_module_data(self):
        routes = {"menu": "/menu", "reviews": "/reviews", "loyalty": "/stamps", "analytics": "/analytics",
                  "catalogs": "/catalogs", "ai": "/ai", "feedback": "/feedback", "offers": "/offers",
                  "points": "/loyalty", "customers": "/customers", "team": "/team", "qr": "/qr-links",
                  "bookings": "/bookings", "marketing": "/campaigns", "subscription": "/billing"}
        for module, path in routes.items():
            self.store["action_permissions"] = {module: {"view": False}}
            with self.subTest(module=module):
                response = self.client.get(f"/api/stores/{self.store['_id']}{path}")
                self.assertEqual(response.status_code, 403, response.text)

    def test_profile_and_branding_updates_respect_both_view_and_edit_locks(self):
        for module in ("profile", "branding"):
            for action in ("view", "edit"):
                self.store["action_permissions"] = {module: {action: False}}
                for body in ({"name": "Changed"}, {"primary_color": "#123456"}, {"name": "Changed", "primary_color": "#123456"}, {"gallery": ["https://example.test/new.jpg"]}):
                    with self.subTest(module=module, action=action, body=body):
                        response = self.client.patch(f"/api/stores/{self.store['_id']}", json=body)
                        self.assertEqual(response.status_code, 403, response.text)
        self.db.stores.find_one_and_update.assert_not_awaited()

    def test_unlocked_branding_can_be_updated(self):
        response = self.client.patch(f"/api/stores/{self.store['_id']}", json={"primary_color": "#123456"})
        self.assertEqual(response.status_code, 200, response.text)
        self.db.stores.find_one_and_update.assert_awaited_once()

    def test_homepage_gallery_can_be_replaced_reordered_and_cleared_by_both_admin_roles(self):
        for role in ("super_admin", "store_admin"):
            self.user["role"] = role
            for photos in (["https://example.test/two.jpg", "https://example.test/one.jpg"], []):
                with self.subTest(role=role, photos=photos):
                    response = self.client.patch(f"/api/stores/{self.store['_id']}", json={"gallery": photos})
                    self.assertEqual(response.status_code, 200, response.text)
                    scope, update = self.db.stores.find_one_and_update.call_args.args
                    self.assertEqual(scope, {"_id": self.store["_id"]})
                    self.assertEqual(update["$set"]["gallery"], photos)

    def test_gallery_rejects_unsafe_urls_and_more_than_twenty_photos(self):
        for photos in (["javascript:alert(1)"], ["https://example.test/photo.jpg"] * 21):
            response = self.client.patch(f"/api/stores/{self.store['_id']}", json={"gallery": photos})
            self.assertEqual(response.status_code, 422, response.text)
        self.db.stores.find_one_and_update.assert_not_awaited()

    def test_readonly_stamp_program_cannot_be_configured(self):
        self.store["action_permissions"] = {"loyalty": {"configure": False}}
        response = self.client.put(f"/api/stores/{self.store['_id']}/stamps/program", json={"target": 6, "reward_description": "Reward"})
        self.assertEqual(response.status_code, 403, response.text)
