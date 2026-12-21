import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
import pytest
from bson import ObjectId
from fastapi import HTTPException, Response
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "bootstrap_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import routes_bootstrap as routes
import routes_public

class Cursor:
    def __init__(self, rows): self.rows = rows
    def sort(self, *args): return self
    def limit(self, limit): self.rows = self.rows[:limit]; return self
    async def to_list(self, limit): return self.rows[:limit]

def test_compact_public_projection_is_bounded_and_not_customer_specific():
    sid = ObjectId()
    store = {"_id": sid, "slug": "a", "name": "A", "password_hash": "private", "features": {"menu_catalog": True}}
    items = [{"_id": ObjectId(), "name": str(n)} for n in range(500)]
    database = SimpleNamespace(menu_items=SimpleNamespace(find=Mock(return_value=Cursor(items))), catalogs=SimpleNamespace(find=Mock(return_value=Cursor([]))))
    with patch.object(routes, "db", database): result = asyncio.run(routes.compact_payload(store))
    assert len(result["menu"]["items"]) == 8
    assert "password_hash" not in result
    assert database.menu_items.find.call_args.args[0]["store_id"] == sid
    assert "password_hash" not in database.menu_items.find.call_args.args[1]

def test_payment_qr_is_public_only_for_enabled_store_with_active_media():
    sid = ObjectId()
    url = "https://media.example.test/store-qr.webp"
    store = {"_id": sid, "slug": "salon", "payment_qr_url": url}
    find_media = AsyncMock(return_value={"_id": ObjectId()})
    database = SimpleNamespace(media=SimpleNamespace(find_one=find_media))
    with patch.object(routes_public, "db", database):
        assert asyncio.run(routes.compact_payload(store))["payment_qr_url"] is None
        assert asyncio.run(routes_public.public_payload(store))["payment_qr_url"] is None
        find_media.assert_not_awaited()
        store["features"] = {"payment_qr": True}
        assert asyncio.run(routes.compact_payload(store))["payment_qr_url"] == url
        assert asyncio.run(routes_public.public_payload(store))["payment_qr_url"] == url
        find_media.assert_awaited_with(
            {"store_id": sid, "url": url, "kind": "payment_qr", "is_deleted": {"$ne": True}}, {"_id": 1},
        )
        find_media.return_value = None
        assert asyncio.run(routes.compact_payload(store))["payment_qr_url"] is None

def test_cursor_is_bound_to_tenant_and_filter_and_order_is_stable():
    sid = ObjectId()
    rows = [{"_id": ObjectId(), "name": "A", "_page_sort": 0}, {"_id": ObjectId(), "name": "B", "_page_sort": 0}]
    coll = SimpleNamespace(aggregate=Mock(return_value=Cursor(rows)))
    store = {"_id": sid, "features": {"menu_catalog": True}}
    with patch.object(routes, "db", {"menu_items": coll}), patch.object(routes, "live_store", AsyncMock(return_value=store)):
        page = asyncio.run(routes.feature_page("a", "items", Response(), limit=1, cursor="", category="", catalog="", search=""))
        assert page["next_cursor"]
        pipeline = coll.aggregate.call_args.args[0]
        assert pipeline[0]["$match"]["store_id"] == sid
        assert {"$sort": {"_page_sort": 1, "_id": 1}} in pipeline
        with pytest.raises(HTTPException) as error:
            asyncio.run(routes.feature_page("a", "items", Response(), limit=1, cursor=page["next_cursor"], category="", catalog="", search="changed"))
        assert error.value.status_code == 422

def test_private_bootstrap_rejects_admin_identity():
    with pytest.raises(HTTPException) as error:
        asyncio.run(routes.customer_bootstrap("other-business", {"role": "store_admin"}))
    assert error.value.status_code == 403
