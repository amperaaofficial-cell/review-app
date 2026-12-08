"""Catalog cover/gallery regressions with mocked storage only."""
import os
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "catalog_image_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
import core
import routes_store as routes

OLD = "https://example.test/old.jpg"
NEW = "https://example.test/new.jpg"
OTHER = {"url": "https://example.test/second.jpg", "alt": "Side view"}


class CatalogImageTests(unittest.IsolatedAsyncioTestCase):
    async def test_single_image_replacement_preserves_remaining_gallery_and_drops_old_cover_metadata(self):
        current = {"images": [{"url": OLD, "thumb_url": "https://example.test/old-thumb.jpg", "width": 1200}, OTHER]}
        data = await routes._item_doc({}, routes.ItemIn(name="Item", image_url=NEW), partial=True, current=current)
        self.assertEqual(data["images"], [{"url": NEW}, OTHER])
        self.assertEqual(data["image_url"], NEW)
        self.assertEqual(current["images"][0]["url"], OLD)

    async def test_unchanged_cover_preserves_its_metadata(self):
        current = {"images": [{"url": OLD, "alt": "Front view", "width": 1200}, OTHER]}
        data = await routes._item_doc({}, routes.ItemIn(name="Item", image_url=OLD), partial=True, current=current)
        self.assertEqual(data["images"], current["images"])

    async def test_removing_cover_promotes_next_photo_and_clears_last_photo(self):
        for gallery, expected in (([{"url": OLD}, OTHER], [OTHER]), ([{"url": OLD}], []), ([], [])):
            with self.subTest(gallery=gallery):
                data = await routes._item_doc({}, routes.ItemIn(name="Item", image_url=None), partial=True, current={"images": gallery})
                self.assertEqual(data["images"], expected)
                self.assertEqual(data["image_url"], expected[0]["url"] if expected else None)

    async def test_gallery_save_is_authoritative_even_when_cleared(self):
        for gallery in ([{"url": NEW}, OTHER], []):
            with self.subTest(gallery=gallery):
                data = await routes._item_doc({}, routes.ItemIn(name="Item", images=gallery, image_url=OLD), partial=True)
                self.assertEqual(data["image_url"], NEW if gallery else None)
                self.assertEqual([image["url"] for image in data["images"]], [image["url"] for image in gallery])

    async def test_create_and_old_items_with_only_a_cover_get_consistent_gallery(self):
        for partial in (True, False):
            data = await routes._item_doc({}, routes.ItemIn(name="Item", image_url=NEW), partial=partial)
            self.assertEqual(data["images"], [{"url": NEW}])
            self.assertEqual(data["image_url"], NEW)

    async def test_non_image_updates_leave_gallery_and_cover_untouched(self):
        data = await routes._item_doc({}, routes.ItemIn(name="Item", sort=2), partial=True)
        self.assertNotIn("images", data)
        self.assertNotIn("image_url", data)

    async def test_uploaded_media_urls_work_and_unsafe_urls_are_rejected(self):
        path = "/api/media/file/example.webp"
        data = await routes._item_doc({}, routes.ItemIn(name="Item", image_url=path))
        self.assertEqual(data["images"], [{"url": path}])
        for url in ("javascript:alert(1)", "data:image/png;base64,AAA", "//evil.test/image.jpg", "/untrusted/image.jpg"):
            with self.subTest(url=url), self.assertRaises(ValidationError):
                routes.ItemIn(name="Item", image_url=url)


class CatalogImageRouteTests(unittest.TestCase):
    def setUp(self):
        self.sid, self.iid = ObjectId(), ObjectId()
        self.record = {"_id": self.iid, "store_id": self.sid, "name": "Item", "image_url": OLD, "images": [{"url": OLD}, OTHER]}
        self.stale = False
        self.collection = SimpleNamespace(find_one=AsyncMock(side_effect=lambda scope: deepcopy(self.record)),
                                          find_one_and_update=AsyncMock(side_effect=self.write))
        app = FastAPI(); app.include_router(routes.router)
        app.dependency_overrides[core.current_user] = lambda: {"role": "store_admin"}
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        for patcher in (patch.object(routes, "db", SimpleNamespace(menu_items=self.collection)),
                        patch.object(routes, "menu_store", AsyncMock(return_value={"_id": self.sid})),
                        patch.object(routes, "audit", AsyncMock())):
            patcher.start(); self.addCleanup(patcher.stop)

    async def write(self, scope, update, **kwargs):
        self.assertEqual(scope["_id"], self.iid)
        self.assertEqual(scope["store_id"], self.sid)
        if self.stale:
            return None
        self.record.update(update["$set"])
        return deepcopy(self.record)

    def test_saved_cover_is_the_first_photo_returned_to_the_application(self):
        response = self.client.patch(f"/api/stores/{self.sid}/menu/items/{self.iid}", json={"name": "Item", "image_url": NEW})
        self.assertEqual(response.status_code, 200, response.text)
        item = response.json()
        self.assertEqual(item["image_url"], NEW)
        self.assertEqual(item["images"][0]["url"], NEW)
        self.assertEqual(item["images"][1], OTHER)
        self.collection.find_one.assert_awaited_once_with({"_id": self.iid, "store_id": self.sid})
        scope = self.collection.find_one_and_update.call_args.args[0]
        self.assertEqual(scope["images"], [{"url": OLD}, OTHER])

    def test_concurrent_gallery_change_returns_conflict_instead_of_overwriting(self):
        self.stale = True
        response = self.client.patch(f"/api/stores/{self.sid}/menu/items/{self.iid}", json={"name": "Item", "image_url": NEW})
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.record["images"][0]["url"], OLD)

    def test_other_store_or_missing_item_cannot_be_updated(self):
        self.collection.find_one.side_effect = None
        self.collection.find_one.return_value = None
        response = self.client.patch(f"/api/stores/{self.sid}/menu/items/{self.iid}", json={"name": "Item", "image_url": NEW})
        self.assertEqual(response.status_code, 404, response.text)
        self.collection.find_one_and_update.assert_not_awaited()
