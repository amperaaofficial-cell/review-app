"""Current API contracts through full middleware and a fresh disposable replica DB.

RUN_REVIEW_DB_TESTS=1 and an explicitly isolated MONGO_URL are required.
External email/payment traffic is always mocked. No deployment/domain verification.
"""
import asyncio
import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
from pymongo import AsyncMongoClient
from pymongo.errors import AutoReconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import core
import auth_sessions
import server
import seed
import maintenance
import routes_auth as auth
import routes_v3_super as billing
import routes_media as media
import security_policy


@unittest.skipUnless(os.environ.get("RUN_REVIEW_DB_TESTS") == "1", "Explicit isolated DB opt-in required")
class ProductionReadinessTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.name = "ready_" + uuid4().hex
        self.client = AsyncMongoClient(os.environ["MONGO_URL"], serverSelectionTimeoutMS=2000)
        self.db = self.client[self.name]
        self.patches = []
        original_db, original_client = core.db, core.client
        for module in list(sys.modules.values()):
            if module and getattr(module, "__file__", "") and str(Path(module.__file__).resolve()).startswith(str(Path(core.__file__).parent)):
                for name, original, replacement in (("db", original_db, self.db), ("client", original_client, self.client)):
                    if vars(module).get(name) is original:
                        self.patches.append(patch.object(module, name, replacement))
        self.patches.append(patch.dict(os.environ, {"ENVIRONMENT": "development", "VERCEL_ENV": "", "AUTH_COOKIE_SECURE": "true",
            "PUBLIC_APP_ORIGIN": "https://readiness.test", "CORS_ORIGINS": "https://readiness.test", "FRONTEND_URL": "",
            "SUPER_ADMIN_EMAIL": "super@example.com", "SUPER_ADMIN_PASSWORD": "Synthetic-readiness-only-1234",
            "DEMO_ADMIN_EMAIL": "owner@example.com", "DEMO_ADMIN_PASSWORD": "Synthetic-readiness-only-1234"}))
        for item in self.patches:
            item.start()
        self.addAsyncCleanup(self.cleanup)
        await seed.ensure_indexes()
        await seed.seed_all()
        self.store = await self.db.stores.find_one({"slug": "amperaa-demo"})
        self.sid = str(self.store["_id"])
        self.http = httpx.AsyncClient(transport=httpx.ASGITransport(server.app), base_url="https://readiness.test", headers={"Origin": "https://readiness.test"})

    async def cleanup(self):
        if hasattr(self, "http"):
            await self.http.aclose()
        assert self.name.startswith("ready_") and len(self.name) == 38
        await self.client.drop_database(self.name)
        await self.client.close()
        for item in reversed(self.patches):
            item.stop()

    async def request(self, method, path, expected=200, **kwargs):
        response = await self.http.request(method, "/api" + path, **kwargs)
        self.assertEqual(response.status_code, expected, f"{method} {path}: {response.text[:300]}")
        return response

    async def login(self, role="owner"):
        self.http.cookies.clear()
        return await self.request("POST", "/auth/login", json={"email": role + "@example.com", "password": "Synthetic-readiness-only-1234"})

    async def test_admin_and_super_database_backed_read_matrix(self):
        await self.login()
        for path in ("", "/permissions", "/analytics", "/reviews", "/menu", "/catalogs", "/customers", "/customer-contacts",
                     "/bookings", "/offers", "/loyalty", "/stamps", "/team", "/qr-links", "/billing", "/service-requests", "/service-report"):
            with self.subTest(admin=path):
                await self.request("GET", f"/stores/{self.sid}{path}")
        await self.request("GET", "/super/dashboard", 403)
        await self.login("super")
        for path in ("/dashboard", "/stores", "/categories", "/templates", "/usage", "/audit", "/settings", "/plans", "/topics", "/stamps", "/permission-schema", "/customer-contacts", "/account-assistance",
                     "/review-analytics/overview", "/review-analytics/stores", "/review-analytics/trends", "/review-analytics/inventory", "/review-analytics/usage-history"):
            with self.subTest(super=path):
                await self.request("GET", "/super" + path)

    async def test_admin_crud_permissions_and_tenant_isolation(self):
        await self.login()
        root = f"/stores/{self.sid}"
        await self.request("PATCH", root, json={"welcome_message": "Readiness verified"})
        category = (await self.request("POST", root + "/menu/categories", json={"name": "Local category", "sort": 10})).json()
        item = (await self.request("POST", root + "/menu/items", json={"name": "Local item", "price": 120, "category_id": category["id"]})).json()
        await self.request("PATCH", root + "/menu/items/" + item["id"], json={"name": "Updated local item", "price": 125, "category_id": category["id"]})
        await self.request("POST", root + "/catalogs", json={"name": "Local catalog"})
        await self.request("POST", root + "/offers", json={"title": "Local offer", "kind": "percent", "value": 5})
        await self.login("super")
        other = (await self.request("POST", "/super/stores", json={"name": "Other tenant", "slug": "other-readiness"})).json()
        await self.request("PUT", f"/super/stores/{self.sid}/permissions", json={"action_permissions": {"offers": {"create": False}}})
        await self.login()
        await self.request("POST", root + "/offers", 403, json={"title": "Forbidden offer", "kind": "percent", "value": 5})
        for path in ("", "/menu", "/customers", "/service-report"):
            await self.request("GET", f"/stores/{other['id']}{path}", 403)

    async def test_payment_signature_atomic_rollback_retry_and_idempotency(self):
        await self.login()
        original_subscription = (await self.db.stores.find_one({"_id": self.store["_id"]})).get("subscription", {})
        await self.db.plans.insert_one({"key": "readiness-plan", "name": "Local plan", "limits": {}})
        await self.db.payment_orders.insert_one({"order_id": "order_local", "store_id": self.store["_id"], "plan_key": "readiness-plan", "cycle": "monthly", "amount": 12000, "status": "created"})
        signature = hmac.new(b"mock-provider-secret", b"order_local|payment_local", hashlib.sha256).hexdigest()
        payload = {"razorpay_order_id": "order_local", "razorpay_payment_id": "payment_local", "razorpay_signature": signature}
        path = f"/stores/{self.sid}/billing/razorpay/verify"
        with patch.object(billing, "rzp", return_value=("mock-key", "mock-provider-secret")):
            await self.request("POST", path, 400, json={**payload, "razorpay_signature": "forged"})
            with patch.object(billing, "make_invoice", AsyncMock(side_effect=RuntimeError("simulated invoice failure"))):
                with self.assertRaises(RuntimeError):
                    await self.http.post("/api" + path, json=payload)
            self.assertEqual((await self.db.payment_orders.find_one({"order_id": "order_local"}))["status"], "created")
            self.assertEqual(original_subscription, (await self.db.stores.find_one({"_id": self.store["_id"]})).get("subscription", {}))
            await self.request("POST", path, json=payload)
            after = (await self.db.stores.find_one({"_id": self.store["_id"]}))["subscription"]["ends_at"]
            await self.request("POST", path, json=payload)
            self.assertEqual(await self.db.invoices.count_documents({"method": "razorpay"}), 1)
            self.assertEqual((await self.db.stores.find_one({"_id": self.store["_id"]}))["subscription"]["ends_at"], after)
        self.http.cookies.clear()
        with patch.dict(os.environ, {"RAZORPAY_WEBHOOK_SECRET": "mock-webhook-secret"}):
            for raw in (b"invalid-json", b'[]', b'{"event":"payment.captured","payload":[]}'):
                sig = hmac.new(b"mock-webhook-secret", raw, hashlib.sha256).hexdigest()
                await self.request("POST", "/billing/razorpay/webhook", 400, content=raw, headers={"X-Razorpay-Signature": sig})
            raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"order_id": "order_local", "id": "payment_local"}}}}).encode()
            sig = hmac.new(b"mock-webhook-secret", raw, hashlib.sha256).hexdigest()
            await self.request("POST", "/billing/razorpay/webhook", content=raw, headers={"X-Razorpay-Signature": sig})
            self.assertEqual(await self.db.invoices.count_documents({"method": "razorpay"}), 1)

    async def test_recovery_delivery_failure_and_deleted_user_are_safe(self):
        # Real provider wire contract, mocked transport and synthetic recipient.
        captured = []
        def reject(request):
            captured.append(json.loads(request.content))
            return httpx.Response(503, json={"error": "private provider detail"})
        transport = httpx.AsyncClient(transport=httpx.MockTransport(reject))
        with patch.dict(os.environ, {"RESEND_API_KEY": "mock-email-key"}), patch.object(httpx, "AsyncClient", return_value=transport):
            response = await self.request("POST", "/auth/forgot", json={"email": "owner@example.com"})
        self.assertTrue(response.json()["ok"])
        self.assertIn("https://readiness.test/reset-password?token=", captured[0]["html"])
        self.assertNotIn("private", response.text)
        self.assertEqual(await self.db.password_resets.count_documents({}), 0)
        token = "deleted-account-reset-token-only"
        from bson import ObjectId
        from datetime import timedelta
        await self.db.password_resets.insert_one({"token_hash": hashlib.sha256(token.encode()).hexdigest(), "user_id": ObjectId(), "used": False, "expires_at": core.now() + timedelta(hours=1)})
        await self.request("POST", "/auth/reset", 400, json={"token": token, "password": "Synthetic-new-password-1234"})

    async def test_recovery_delivery_success_and_single_use_reset(self):
        captured = []
        def deliver(request):
            self.assertEqual(str(request.url), "https://api.resend.com/emails")
            captured.append(json.loads(request.content))
            return httpx.Response(200, json={"id": "mock-email-id"})
        transport = httpx.AsyncClient(transport=httpx.MockTransport(deliver))
        with patch.dict(os.environ, {"RESEND_API_KEY": "mock-email-key"}), patch.object(httpx, "AsyncClient", return_value=transport):
            await self.request("POST", "/auth/forgot", json={"email": "owner@example.com"})
        import re
        token = re.search(r"token=([A-Za-z0-9_-]+)", captured[0]["html"]).group(1)
        body = {"token": token, "password": "Synthetic-new-password-1234"}
        await self.request("POST", "/auth/reset", json=body)
        await self.request("POST", "/auth/reset", 400, json=body)
        await self.request("POST", "/auth/login", json={"email": "owner@example.com", "password": body["password"]})

    async def test_cookie_flags_login_lockout_and_rate_limit_ttl(self):
        response = await self.login()
        for cookie in response.headers.get_list("set-cookie"):
            self.assertIn("HttpOnly", cookie)
            self.assertIn("Secure", cookie)
            self.assertIn("SameSite=lax", cookie)
        self.http.cookies.clear()
        for _ in range(5):
            await self.request("POST", "/auth/login", 401, json={"email": "missing@example.com", "password": "synthetic-wrong-password"})
        await self.request("POST", "/auth/login", 429, json={"email": "missing@example.com", "password": "synthetic-wrong-password"})
        self.assertEqual((await self.db.rate_limits.index_information())["expires_at_1"]["expireAfterSeconds"], 0)

    async def test_multipart_upload_reencodes_bytes_and_rejects_forgery(self):
        import io
        from PIL import Image
        from unittest.mock import MagicMock
        await self.login()
        data = io.BytesIO()
        Image.new("RGB", (800, 600), "orange").save(data, "PNG")
        storage = MagicMock()
        values = {"R2_ACCOUNT_ID": "mock-account", "R2_ACCESS_KEY_ID": "mock-access", "R2_SECRET_ACCESS_KEY": "mock-secret",
                  "R2_BUCKET": "mock-bucket", "R2_PUBLIC_URL": "https://media.example.com"}
        with patch.dict(os.environ, values), patch.object(media, "s3", return_value=storage):
            result = await self.request("POST", "/media/upload", data={"store_id": self.sid, "kind": "menu"}, files={"file": ("image.png", data.getvalue(), "image/png")})
            self.assertEqual(result.json()["content_type"], "image/webp")
            self.assertEqual(storage.put_object.call_count, 2)
            for call in storage.put_object.call_args_list:
                self.assertEqual(call.kwargs["ContentType"], "image/webp")
                Image.open(io.BytesIO(call.kwargs["Body"])).verify()
            await self.request("POST", "/media/upload", 422, data={"store_id": self.sid, "kind": "menu"}, files={"file": ("forged.png", b"<script>forged-image</script>", "image/png")})

    async def test_google_business_refresh_and_sync_use_mocked_provider(self):
        from datetime import timedelta
        await self.login()
        await self.db.gbp_connections.insert_one({"store_id": self.store["_id"], "status": "connected", "access_token": "mock-expired-access", "refresh_token": "mock-refresh",
            "expires_at": core.now() - timedelta(seconds=1), "account": "accounts/mock", "location": "locations/mock-location"})
        real_client = httpx.AsyncClient
        requests = []
        def provider(request):
            requests.append(request)
            if request.url.host == "oauth2.googleapis.com":
                return httpx.Response(200, json={"access_token": "mock-new-access", "expires_in": 3600})
            self.assertEqual(request.headers["Authorization"], "Bearer mock-new-access")
            return httpx.Response(200, json={"reviews": [{"reviewId": "mock-review", "starRating": "FIVE", "comment": "Synthetic review", "reviewer": {"displayName": "Local tester"}}]})
        with patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "mock-client", "GOOGLE_CLIENT_SECRET": "mock-client-secret"}), patch.object(httpx, "AsyncClient", side_effect=lambda **kwargs: real_client(transport=httpx.MockTransport(provider), **kwargs)):
            response = await self.request("POST", f"/stores/{self.sid}/gbp/sync")
        self.assertEqual(response.json(), {"synced": 1})
        self.assertEqual(len(requests), 2)
        self.assertEqual(await self.db.gbp_reviews.count_documents({"store_id": self.store["_id"], "review_id": "mock-review"}), 1)

    async def test_health_readiness_cors_csrf_headers_and_safe_database_errors(self):
        await server.startup()
        await self.request("GET", "/health")
        await self.request("GET", "/ready")
        response = await self.request("GET", "/auth/session")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        self.assertEqual(response.headers["access-control-allow-origin"], "https://readiness.test")
        blocked = await self.http.options("/api/auth/me", headers={"Origin": "https://unapproved.invalid", "Access-Control-Request-Method": "GET"})
        self.assertEqual(blocked.status_code, 400)
        await self.login()
        denied = await self.http.post("/api/auth/logout", headers={"Origin": "https://unapproved.invalid"})
        self.assertEqual(denied.status_code, 403)
        with patch.object(server, "reset_maintenance_response", AsyncMock(side_effect=AutoReconnect("sensitive-connection-detail"))):
            error = await self.http.get("/api/super/dashboard")
        self.assertEqual(error.status_code, 503)
        self.assertNotIn("sensitive", error.text)
        self.assertEqual(error.headers["cache-control"], "no-store")

    async def test_maintenance_idempotency_indexes_and_driver_rollback(self):
        # Provision uses patched module DB handles, explicitly the generated DB.
        await maintenance.provision(self.db)
        first = await self.db.migrations.count_documents({"complete": True, "_id": {"$regex": "^" + maintenance.VERSION + ":"}})
        await maintenance.provision(self.db)
        self.assertEqual(await self.db.migrations.count_documents({"complete": True, "_id": {"$regex": "^" + maintenance.VERSION + ":"}}), first)
        self.assertEqual(first, 4)
        self.assertEqual((await self.db.refresh_tokens.index_information())["expires_at_1"]["expireAfterSeconds"], 0)
        self.assertTrue((await self.db.users.index_information())["email_1"]["unique"])
        from mongo_driver import create_client, close_client, aggregate_cursor
        with patch.dict(os.environ, {"MONGO_DRIVER": "motor"}):
            legacy = create_client(os.environ["MONGO_URL"])
            try:
                rows = await (await aggregate_cursor(legacy[self.name].stores, [{"$match": {"_id": self.store["_id"]}}])).to_list(1)
                self.assertEqual(rows[0]["slug"], "amperaa-demo")
            finally:
                await close_client(legacy)


def test_production_rejects_placeholder_and_invalid_explicit_recovery_origin():
    values = {"ENVIRONMENT": "production", "VERCEL_ENV": "", "CORS_ORIGINS": "https://app.test", "PUBLIC_APP_ORIGIN": "https://app.test",
              "FRONTEND_URL": "", "AUTH_COOKIE_SECURE": "true", "JWT_SECRET": "REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_BYTES"}
    with patch.dict(os.environ, values):
        with unittest.TestCase().assertRaises(ValueError):
            security_policy.validate_security()
    values.update(JWT_SECRET=secrets.token_urlsafe(48), PUBLIC_APP_ORIGIN="https://app.test/unsafe-path")
    with patch.dict(os.environ, values):
        with unittest.TestCase().assertRaises(ValueError):
            security_policy.validate_security()
