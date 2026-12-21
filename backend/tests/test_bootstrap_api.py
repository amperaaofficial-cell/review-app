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

def test_payment_details_are_public_only_for_enabled_store():
    url = "https://media.example.test/store-qr.webp"
    store = {"_id": ObjectId(), "slug": "salon", "payment_qr_url": url, "payment_upi_id": "salon@test"}
    fields = {"payment_qr_url", "payment_upi_id"}
    for payload in (routes.compact_payload, routes_public.public_payload):
        result = asyncio.run(payload(store))
        assert {key: result[key] for key in fields} == dict.fromkeys(fields)
    store["features"] = {"payment_qr": True}
    for payload in (routes.compact_payload, routes_public.public_payload):
        result = asyncio.run(payload(store))
        assert {key: result[key] for key in fields} == {key: store[key] for key in fields}
    store["payment_qr_url"] = None
    result = asyncio.run(routes.compact_payload(store))
    assert result["payment_qr_url"] is None
    assert result["payment_upi_id"] == "salon@test"

def test_live_payment_options_return_current_recipient_and_are_never_cached():
    store = {"name": "New name", "features": {"payment_qr": True}, "payment_upi_id": "salon@test"}
    response = Response()
    with patch.object(routes_public, "live_store", AsyncMock(return_value=store)), \
            patch.object(routes_public, "rate_limit", AsyncMock()), patch.object(routes_public, "client_ip", Mock()):
        details = asyncio.run(routes_public.payment_qr("salon", None, response))
    assert details == {"url": None, "upi_id": "salon@test", "payee_name": "New name"}
    assert response.headers["cache-control"] == "no-store"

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
