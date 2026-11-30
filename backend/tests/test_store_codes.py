"""Offline coverage for allocation, migrations, validation and edit permissions."""
import asyncio
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "store_code_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from pymongo.errors import DuplicateKeyError
from store_codes import backfill_store_codes, insert_store_with_code
from routes_store import StoreIn, clean_store_update
import routes_store
import routes_super


def conflict(field, value):
    return DuplicateKeyError("Duplicate " + field, 11000, {"keyPattern": {field: 1}, "keyValue": {field: value}})


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, fields):
        self.rows.sort(key=lambda row: (row.get("created_at", 0), str(row["_id"])))
        return self

    async def to_list(self, count):
        await asyncio.sleep(0)
        return self.rows[:count]

    def __aiter__(self):
        async def iterate():
            for row in self.rows:
                yield row
        return iterate()


class Stores:
    def __init__(self, rows=()):
        self.rows = [dict(row) for row in rows]

    def find(self, query, projection=None):
        if query.get("store_code") is None:
            rows = [row for row in self.rows if row.get("store_code") is None]
        else:
            rows = [row for row in self.rows if isinstance(row.get("store_code"), int) and 1001 <= row["store_code"] <= 9999]
        return Cursor([dict(row) for row in rows])

    async def insert_one(self, document):
        await asyncio.sleep(0)
        for row in self.rows:
            if row.get("store_code") == document["store_code"]:
                raise conflict("store_code", document["store_code"])
            if document.get("slug") and row.get("slug") == document["slug"]:
                raise conflict("slug", document["slug"])
        record = {"_id": ObjectId(), **document}
        self.rows.append(record)
        return SimpleNamespace(inserted_id=record["_id"])

    async def update_one(self, query, update):
        for row in self.rows:
            if row["_id"] == query["_id"] and row.get("store_code") is None:
                code = update["$set"]["store_code"]
                if any(other.get("store_code") == code for other in self.rows):
                    raise conflict("store_code", code)
                row.update(update["$set"])
                return SimpleNamespace(modified_count=1)
        return SimpleNamespace(modified_count=0)

    async def find_one(self, query, projection=None):
        return next((row for row in self.rows if row["_id"] == query["_id"] and row.get("store_code") is None), None)


class StoreCodeTests(unittest.IsolatedAsyncioTestCase):
    async def test_first_store_starts_at_1001_and_manual_codes_are_skipped(self):
        database = SimpleNamespace(stores=Stores())
        first = {"name": "First"}
        await insert_store_with_code(database, first)
        await insert_store_with_code(database, {"name": "Manual", "store_code": 1002})
        third = {"name": "Third"}
        await insert_store_with_code(database, third)
        self.assertEqual(first["store_code"], 1001)
        self.assertEqual(third["store_code"], 1003)

    async def test_concurrent_creations_retry_conflicts_and_get_distinct_codes(self):
        database = SimpleNamespace(stores=Stores())
        documents = [{"name": str(i)} for i in range(20)]
        await asyncio.gather(*(insert_store_with_code(database, doc) for doc in documents))
        self.assertEqual(sorted(doc["store_code"] for doc in documents), list(range(1001, 1021)))

    async def test_backfill_is_oldest_first_idempotent_and_keeps_manual_codes(self):
        oldest, newest, manual = ObjectId(), ObjectId(), ObjectId()
        database = SimpleNamespace(stores=Stores([
            {"_id": newest, "created_at": 2},
            {"_id": manual, "store_code": 1002, "created_at": 0},
            {"_id": oldest, "created_at": 1, "store_code": None},
        ]))
        await asyncio.gather(backfill_store_codes(database), backfill_store_codes(database))
        assigned = {row["_id"]: row["store_code"] for row in database.stores.rows}
        self.assertEqual(assigned, {oldest: 1001, newest: 1003, manual: 1002})
        await backfill_store_codes(database)
        self.assertEqual(assigned, {row["_id"]: row["store_code"] for row in database.stores.rows})

    async def test_exhaustion_never_issues_a_five_digit_code(self):
        database = SimpleNamespace(stores=Stores({"_id": ObjectId(), "store_code": code} for code in range(1001, 10000)))
        with self.assertRaises(HTTPException) as error:
            await insert_store_with_code(database, {})
        self.assertEqual(error.exception.status_code, 409)

    async def test_slug_conflicts_are_not_mistaken_for_code_collisions(self):
        database = SimpleNamespace(stores=Stores([{"_id": ObjectId(), "slug": "existing", "store_code": 1001}]))
        with self.assertRaises(DuplicateKeyError):
            await insert_store_with_code(database, {"slug": "existing"})

    def test_codes_require_integer_values_in_the_four_digit_range(self):
        for value in (1000, 10000, -1, 1001.5, "1001", True):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                StoreIn(store_code=value)
        self.assertEqual(StoreIn(store_code=1001).store_code, 1001)
        self.assertEqual(StoreIn(store_code=9999).store_code, 9999)

    def test_only_super_admin_can_change_codes_and_codes_cannot_be_cleared(self):
        body = StoreIn(store_code=2345)
        with self.assertRaises(HTTPException) as error:
            clean_store_update(body, {"role": "store_admin"}, {"store_code": 1001})
        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(clean_store_update(body, {"role": "super_admin"}, {}), {"store_code": 2345})
        with self.assertRaises(HTTPException) as error:
            clean_store_update(StoreIn(store_code=None), {"role": "super_admin"}, {"store_code": 1001})
        self.assertEqual(error.exception.status_code, 422)

    async def test_duplicate_manual_edit_returns_a_code_specific_conflict(self):
        store = {"_id": ObjectId(), "store_code": 1001}
        collection = SimpleNamespace(find_one_and_update=AsyncMock(side_effect=conflict("store_code", 1002)))
        with patch.object(routes_store, "store_access", AsyncMock(return_value=store)), patch.object(routes_store, "authorize", AsyncMock()), patch.object(routes_store, "db", SimpleNamespace(stores=collection)):
            with self.assertRaises(HTTPException) as error:
                await routes_store.update_store(str(store["_id"]), StoreIn(store_code=1002), None, {"role": "super_admin"})
        self.assertEqual(error.exception.status_code, 409)
        self.assertIn("store code", error.exception.detail)

    async def test_store_list_searches_and_projects_the_code(self):
        aggregate = Mock(return_value=SimpleNamespace(to_list=AsyncMock(return_value=[])))
        database = SimpleNamespace(stores=SimpleNamespace(aggregate=aggregate, count_documents=AsyncMock(return_value=0)))
        with patch.object(routes_super, "db", database):
            await routes_super.list_stores(q="1001", user={"role": "super_admin"})
        pipeline = aggregate.call_args.args[0]
        self.assertIn({"store_code": 1001}, pipeline[0]["$match"]["$or"])
        self.assertEqual(pipeline[-1]["$project"]["store_code"], 1)
