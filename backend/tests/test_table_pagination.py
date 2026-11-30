"""Offline regressions for console list boundaries and tenant-scoped paging."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "hospitality_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import HTTPException
from table_pagination import table_find
import routes_v3_store as routes
import routes_super as super_routes


class TablePaginationTests(unittest.IsolatedAsyncioTestCase):
    def collection(self):
        cursor = Mock()
        cursor.sort.return_value = cursor
        cursor.skip.return_value = cursor
        cursor.limit.return_value = cursor
        cursor.to_list = AsyncMock(return_value=[{"_id": ObjectId(), "name": "Visible record"}])
        collection = SimpleNamespace(find=Mock(return_value=cursor), count_documents=AsyncMock(return_value=1000000))
        return collection, cursor

    async def test_a_page_keeps_tenant_scope_and_only_materializes_requested_rows(self):
        collection, cursor = self.collection()
        scope = {"store_id": ObjectId(), "status": "pending"}
        rows, total = await table_find(collection, scope, [("created_at", -1)], page=3, size=50)
        collection.find.assert_called_once_with(scope)
        collection.count_documents.assert_awaited_once_with(scope)
        cursor.skip.assert_called_once_with(100)
        cursor.limit.assert_called_once_with(50)
        cursor.to_list.assert_awaited_once_with(50)
        cursor.sort.assert_called_once_with([("created_at", -1), ("_id", -1)])
        self.assertEqual(total, 1000000)
        self.assertEqual(len(rows), 1)

    async def test_invalid_pages_are_rejected_before_querying(self):
        for page, size in [(0, 20), (-1, 20), (1, 0), (1, 101)]:
            collection, _ = self.collection()
            with self.subTest(page=page, size=size), self.assertRaises(HTTPException) as exc:
                await table_find(collection, {}, [], page, size)
            self.assertEqual(exc.exception.status_code, 422)
            collection.find.assert_not_called()

    async def test_booking_route_pages_after_authorization_and_retains_picker_compatibility(self):
        collection, cursor = self.collection()
        sid = ObjectId()
        with patch.object(routes, "db", SimpleNamespace(bookings=collection)), patch.object(routes, "authorize", AsyncMock(return_value={"_id": sid})) as authorize:
            result = await routes.bookings("store", page=2, size=10, user={"role": "store_admin"})
            authorize.assert_awaited_once_with("store", {"role": "store_admin"}, "bookings")
            collection.find.assert_called_with({"store_id": sid})
            cursor.skip.assert_called_with(10)
            self.assertEqual(result["total"], 1000000)
            self.assertEqual(result["size"], 10)
            legacy = await routes.bookings("store", user={"role": "store_admin"})
            self.assertIsInstance(legacy, list)

    async def test_store_admin_table_only_fetches_public_fields_for_members_on_the_requested_page(self):
        sid, uid = ObjectId(), ObjectId()
        memberships, cursor = self.collection()
        cursor.to_list.return_value = [{"_id": ObjectId(), "store_id": sid, "user_id": uid}]
        users_cursor = SimpleNamespace(to_list=AsyncMock(return_value=[{"_id": uid, "name": "Admin", "email": "admin@example.com"}]))
        users = SimpleNamespace(find=Mock(return_value=users_cursor))
        fake_db = SimpleNamespace(store_memberships=memberships, users=users, stores=SimpleNamespace(find_one=AsyncMock(return_value={"_id": sid})))
        with patch.object(super_routes, "db", fake_db):
            result = await super_routes.list_store_owners(str(sid), page=2, size=10, user={"role": "super_admin"})
        memberships.find.assert_called_once_with({"store_id": sid})
        users.find.assert_called_once_with({"_id": {"$in": [uid]}}, {"name": 1, "email": 1, "last_login_at": 1})
        self.assertEqual(result["items"][0]["email"], "admin@example.com")
        self.assertEqual(result["total"], 1000000)
