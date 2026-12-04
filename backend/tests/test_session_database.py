"""Real session behavior in fresh disposable databases; opt-in only."""
import os
import asyncio
import sys
import unittest
from datetime import timedelta
from pathlib import Path
from uuid import uuid4
from unittest.mock import patch
from fastapi import FastAPI, HTTPException
from httpx import ASGITransport, AsyncClient
from pymongo import AsyncMongoClient
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import core
import routes_auth as auth
import auth_sessions
import routes_public
import review_cooldowns


@unittest.skipUnless(os.environ.get("RUN_REVIEW_DB_TESTS") == "1", "Explicit isolated database test opt-in required")
class SessionDatabaseTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.name = "auth_" + uuid4().hex
        self.client = AsyncMongoClient(os.environ["MONGO_URL"], serverSelectionTimeoutMS=2000)
        self.db = self.client[self.name]
        self.patches = [patch.object(module, "db", self.db) for module in (core, auth, auth_sessions, routes_public, review_cooldowns)]
        for item in self.patches: item.start()
        self.addAsyncCleanup(self.cleanup)
        await self.db.users.create_index("email", unique=True)
        app = FastAPI()
        app.include_router(auth.router)
        self.http = AsyncClient(transport=ASGITransport(app), base_url="https://test")

    async def cleanup(self):
        if hasattr(self, "http"): await self.http.aclose()
        assert self.name.startswith("auth_") and len(self.name) == 37
        await self.client.drop_database(self.name)
        await self.client.close()
        for item in reversed(self.patches): item.stop()

    async def register(self, email="a@example.com"):
        response = await self.http.post("/api/auth/register", json={"name": "A", "email": email, "password": "test-password-1234"})
        self.assertEqual(response.status_code, 200, response.text)
        return response

    async def test_anonymous_rotation_replay_and_revoked_access(self):
        self.assertIsNone((await self.http.get("/api/auth/session")).json())
        await self.register()
        previous = self.http.cookies.get("refresh_token")
        response = await self.http.post("/api/auth/refresh")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotEqual(previous, self.http.cookies.get("refresh_token"))
        self.assertEqual((await self.http.get("/api/auth/me")).status_code, 200)
        await self.db.refresh_tokens.update_one({"_id": auth_sessions.fingerprint(previous)}, {"$set": {"used_at": core.now() - timedelta(seconds=6)}})
        response = await self.http.post("/api/auth/refresh", headers={"Cookie": f"refresh_token={previous}"})
        self.assertEqual(response.status_code, 401)
        self.assertEqual((await self.http.get("/api/auth/me")).status_code, 401)

    async def test_logout_revokes_copied_refresh_and_access(self):
        await self.register()
        refresh, access = self.http.cookies.get("refresh_token"), self.http.cookies.get("access_token")
        self.assertEqual((await self.http.post("/api/auth/logout")).status_code, 200)
        self.assertEqual((await self.http.post("/api/auth/refresh", headers={"Cookie": f"refresh_token={refresh}"})).status_code, 401)
        self.assertEqual((await self.http.get("/api/auth/me", headers={"Cookie": f"access_token={access}"})).status_code, 401)

    async def test_concurrent_refresh_has_one_successor_and_keeps_family_active(self):
        await self.register()
        token = self.http.cookies.get("refresh_token")
        responses = await asyncio.gather(*[self.http.post("/api/auth/refresh", headers={"Cookie": f"refresh_token={token}"}) for _ in range(2)])
        self.assertIn(200, [response.status_code for response in responses])
        self.assertTrue(all(response.status_code in (200, 409) for response in responses))
        self.assertEqual(await self.db.refresh_tokens.count_documents({}), 2)
        self.assertEqual(await self.db.auth_sessions.count_documents({"revoked": True}), 0)
        self.assertEqual((await self.http.get("/api/auth/me")).status_code, 200)

    async def test_password_change_preserves_new_session_and_revokes_previous(self):
        await self.register()
        previous = self.http.cookies.get("access_token")
        response = await self.http.post("/api/auth/change-password", json={"current_password": "test-password-1234", "new_password": "changed-password-1234"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual((await self.http.get("/api/auth/me")).status_code, 200)
        self.assertEqual((await self.http.get("/api/auth/me", headers={"Cookie": f"access_token={previous}"})).status_code, 401)

    async def test_google_signin_and_owned_session_revocation(self):
        with patch.object(auth, "verify_google", return_value={"sub": "google-unit", "email": "google@example.com", "name": "G"}):
            response = await self.http.post("/api/auth/google", json={"credential": "mocked-google-credential-long-enough"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["google_linked"])
        sessions = (await self.http.get("/api/auth/sessions")).json()
        self.assertEqual(len(sessions), 1)
        self.assertEqual((await self.http.delete(f"/api/auth/sessions/{sessions[0]['id']}")).status_code, 200)
        self.assertEqual((await self.http.get("/api/auth/me")).status_code, 401)

    async def test_normalized_review_tags_match_legacy_and_stale_rows_exactly(self):
        from bson import ObjectId
        store = {"_id": ObjectId(), "industry": "cafe"}
        base = {"active": True, "rating": 5, "language": "en", "store_ids": [store["_id"]], "is_global": False, "text": "Good service"}
        await self.db.review_templates.insert_many([
            {**base, "tags": ["Good-Service"]},
            {**base, "tags": ["good service"], "tags_source": ["good service"], "tags_normalized": ["good_service"]},
            {**base, "tags": ["different"], "tags_source": ["good service"], "tags_normalized": ["good_service"]}])
        items, total = await routes_public.sample_eligible(store, 5, "en", [], ["good_service"])
        self.assertEqual(total, 2)
        self.assertEqual(len(items), 2)
        self.assertFalse(any(item["tags"] == ["different"] for item in items))

    async def test_batched_checkout_cannot_price_another_business_item(self):
        from bson import ObjectId
        import routes_hospitality as hospitality
        sid, other = ObjectId(), ObjectId()
        own_id, other_id = ObjectId(), ObjectId()
        await self.db.menu_items.insert_many([{"_id": own_id, "store_id": sid, "active": True, "available": True, "name": "Own", "price": 10},
            {"_id": other_id, "store_id": other, "active": True, "available": True, "name": "Other", "price": 99}])
        body = hospitality.ServiceIn(kind="order", request_key="isolated-request-key-1234", name="A", phone="1234567890", items=[{"item_id": str(own_id), "quantity": 1}])
        with patch.object(hospitality, "db", self.db):
            self.assertEqual((await hospitality.price_lines({"_id": sid}, body))[1], 10)
            body.items.append(hospitality.LineIn(item_id=str(other_id), quantity=1))
            with self.assertRaises(HTTPException) as error:
                await hospitality.price_lines({"_id": sid}, body)
            self.assertEqual(error.exception.status_code, 422)

    async def test_passport_join_preserves_only_this_customers_relations(self):
        from bson import ObjectId
        import routes_v3_public as public
        cid, stranger, sid = ObjectId(), ObjectId(), ObjectId()
        await self.db.stores.insert_one({"_id": sid, "name": "Own visit", "slug": "visit", "status": "active"})
        await self.db.loyalty_accounts.insert_many([{"store_id": sid, "customer_id": cid, "points": 12}, {"store_id": sid, "customer_id": stranger, "points": 999}])
        await self.db.favorites.insert_many([{"store_id": sid, "customer_id": cid}, {"store_id": sid, "customer_id": stranger}])
        with patch.object(public, "db", self.db): result = await public.passport({"_id": cid})
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["account"]["points"], 12)
        self.assertEqual(result[0]["favorites"], 1)
