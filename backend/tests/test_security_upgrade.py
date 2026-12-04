import asyncio
import io
import os
import sys
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
import pytest
from bson import ObjectId
from fastapi import HTTPException, Response
from starlette.requests import Request
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "security_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import core
import auth_sessions as sessions
import routes_auth as auth
import security_policy as policy
import routes_media as media


class Records:
    def __init__(self): self.rows = {}
    def match(self, row, query):
        return all((core.aware(row[key]) > core.aware(value["$gt"]) if isinstance(value, dict) and "$gt" in value else row.get(key) == value) for key, value in query.items())
    async def insert_one(self, row): self.rows[row["_id"]] = dict(row)
    async def find_one(self, query, *args):
        return next((dict(row) for row in self.rows.values() if self.match(row, query)), None)
    async def update_one(self, query, update, upsert=False):
        for row in self.rows.values():
            if self.match(row, query):
                row.update(update.get("$set", {}))
                return SimpleNamespace(matched_count=1)
        if upsert:
            self.rows[query["_id"]] = {**query, **update.get("$setOnInsert", {}), **update.get("$set", {})}
        return SimpleNamespace(matched_count=0)
    async def find_one_and_update(self, query, update, **kwargs):
        previous = await self.find_one(query)
        if previous: await self.update_one(query, update)
        return previous


def run_rotation_case(case):
    database = SimpleNamespace(refresh_tokens=Records(), auth_sessions=Records())
    user = {"_id": ObjectId(), "token_version": 0}
    with patch.dict(os.environ, {"JWT_SECRET": "isolated-unit-secret-ABCDEFGHIJKLMNOPQRSTUVWXYZ-123456789"}), patch.object(sessions, "db", database):
        asyncio.run(case(database, user))


def test_refresh_rotation_overlap_and_later_reuse_revokes_family():
    async def case(database, user):
        token, family = await sessions.create_refresh(user)
        claims = core.decode(token, "refresh")
        successor, _ = await sessions.rotate_refresh(token, claims, user)
        assert token != successor
        assert token not in str(database.refresh_tokens.rows)
        overlap, _ = await sessions.rotate_refresh(token, claims, user)
        assert overlap == successor
        database.refresh_tokens.rows[sessions.fingerprint(token)]["used_at"] = core.now() - timedelta(seconds=6)
        with pytest.raises(HTTPException) as error:
            await sessions.rotate_refresh(token, claims, user)
        assert error.value.status_code == 401
        assert database.auth_sessions.rows[family]["revoked"] is True
        with pytest.raises(HTTPException):
            await sessions.rotate_refresh(successor, core.decode(successor, "refresh"), user)
    run_rotation_case(case)


def test_sessions_revoke_only_the_owned_family_and_legacy_refresh_is_rejected():
    async def case(database, user):
        _, family = await sessions.create_refresh(user)
        await sessions.revoke_family(family, ObjectId())
        assert database.auth_sessions.rows[family]["revoked"] is False
        await sessions.revoke_family(family, user["_id"])
        assert database.auth_sessions.rows[family]["revoked"] is True
        with pytest.raises(HTTPException):
            await sessions.rotate_refresh("legacy", {}, user)
    run_rotation_case(case)


def test_recovery_rejects_attacker_origin_before_token_or_email_creation():
    database = SimpleNamespace(store_domains=SimpleNamespace(find_one=AsyncMock(return_value=None)))
    request = Request({"type": "http", "headers": [(b"origin", b"https://attacker.test")]})
    with patch.dict(os.environ, {"CORS_ORIGINS": "https://app.test", "PUBLIC_APP_ORIGIN": "", "FRONTEND_URL": ""}):
        with pytest.raises(HTTPException): asyncio.run(policy.recovery_origin(request, database))
        request = Request({"type": "http", "headers": [(b"origin", b"https://app.test")]})
        assert asyncio.run(policy.recovery_origin(request, database)) == "https://app.test"
        assert policy.origin_value("https://app.test.attacker.test/path") is None


def test_exact_origins_custom_domains_and_proxy_trust():
    database = SimpleNamespace(store_domains=SimpleNamespace(find_one=AsyncMock(return_value={"_id": "verified"})))
    with patch.dict(os.environ, {"CORS_ORIGINS": "https://app.test", "PUBLIC_APP_ORIGIN": "", "FRONTEND_URL": ""}):
        assert asyncio.run(policy.approved_origin("https://custom.test", database))
        assert not asyncio.run(policy.approved_origin("https://custom.test:8443", database))
        assert not asyncio.run(policy.approved_origin(None, database))
        assert not asyncio.run(policy.approved_origin("null", database))
    request = Request({"type": "http", "client": ("192.0.2.2", 20), "headers": [(b"x-forwarded-for", b"198.51.100.7")]})
    with patch.dict(os.environ, {"TRUSTED_PROXY_CIDRS": ""}): assert policy.trusted_client_ip(request) == "192.0.2.2"
    with patch.dict(os.environ, {"TRUSTED_PROXY_CIDRS": "192.0.2.0/24"}): assert policy.trusted_client_ip(request) == "198.51.100.7"


def test_production_requires_strong_secret_secure_cookies_and_exact_origins():
    values = {"ENVIRONMENT": "production", "JWT_SECRET": "weak", "CORS_ORIGINS": "https://app.test", "AUTH_COOKIE_SECURE": "true",
              "PUBLIC_APP_ORIGIN": "", "FRONTEND_URL": ""}
    with patch.dict(os.environ, values), pytest.raises(ValueError): policy.validate_security()
    values["JWT_SECRET"] = "unit-test-random-enough-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789"
    values["CORS_ORIGINS"] = "*"
    with patch.dict(os.environ, values), pytest.raises(ValueError): policy.validate_security()
    values["CORS_ORIGINS"] = "https://app.test"
    values["AUTH_COOKIE_SECURE"] = "false"
    with patch.dict(os.environ, values), pytest.raises(ValueError): policy.validate_security()
    values["AUTH_COOKIE_SECURE"] = "true"
    with patch.dict(os.environ, values): policy.validate_security()


def test_vercel_edge_header_is_trusted_only_in_the_platform_runtime():
    request = Request({"type": "http", "client": ("192.0.2.2", 20), "headers": [
        (b"x-vercel-forwarded-for", b"198.51.100.9"), (b"x-forwarded-for", b"203.0.113.1")]})
    with patch.dict(os.environ, {"VERCEL": "0", "TRUSTED_PROXY_CIDRS": ""}):
        assert policy.trusted_client_ip(request) == "192.0.2.2"
    with patch.dict(os.environ, {"VERCEL": "1", "TRUSTED_PROXY_CIDRS": ""}):
        assert policy.trusted_client_ip(request) == "198.51.100.9"


def test_user_response_does_not_serialize_new_storage_secrets():
    user = {"_id": ObjectId(), "role": "customer", "name": "A", "email": "a@test.invalid", "password_hash": "HASH", "internal_secret": "HIDDEN", "token_version": 9, "google_sub": "private-google-id"}
    payload = asyncio.run(auth.user_payload(user))
    assert payload["google_linked"] and payload["has_password"]
    assert not {"password_hash", "internal_secret", "token_version", "google_sub"} & payload.keys()


def test_direct_upload_rejects_forged_mime_bytes():
    storage = SimpleNamespace(get_object=Mock(return_value={"Body": io.BytesIO(b"<script>not-an-image</script>"), "ContentType": "image/png"}), delete_object=Mock())
    with patch.dict(os.environ, {"R2_BUCKET": "unit"}), patch.object(media, "s3", return_value=storage), pytest.raises(HTTPException):
        media.validate_stored_image("stores/own/upload.png", "logo")
    storage.delete_object.assert_called_once()


def test_cookie_mutations_reject_missing_and_unapproved_origins():
    from fastapi.testclient import TestClient
    import server
    with patch.object(server, "reset_maintenance_response", AsyncMock(return_value=None)), patch.object(server, "approved_origin", AsyncMock(return_value=False)):
        client = TestClient(server.app)
        client.cookies.set("access_token", "opaque")
        assert client.post("/api/auth/logout").status_code == 403
        assert client.post("/api/auth/logout", headers={"Origin": "https://attacker.invalid"}).status_code == 403
