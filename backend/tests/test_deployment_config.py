"""Render staging boundaries use mocks; no production connection is attempted."""
import asyncio
import os
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deployment_config as config
from runtime_config import production

STAGING = {"ENVIRONMENT": "production", "DEPLOYMENT_TARGET": "staging", "RENDER": "true",
           "DB_NAME": "amperaa_staging", "MONGO_URL": "mongodb://synthetic-stage-user:synthetic-password@fixture.invalid/amperaa_staging?authSource=admin"}


@pytest.mark.parametrize("value", ["staging", "prod", "Development", "PRODUCTION", "", " production "])
def test_only_exact_environment_values_are_allowed(value):
    with patch.dict(os.environ, {"ENVIRONMENT": value}, clear=True), pytest.raises(ValueError):
        config.environment()


@pytest.mark.parametrize("value", ["development", "production"])
def test_both_supported_environment_values(value):
    with patch.dict(os.environ, {"ENVIRONMENT": value}, clear=True):
        assert config.environment() == value


@pytest.mark.parametrize("change", [{"DB_NAME": "amperaa_production"}, {"MONGO_URL": "mongodb://u:p@fixture.invalid/amperaa_production"},
    {"MONGO_URL": "mongodb://u:p@fixture.invalid"}, {"MONGO_URL": "mongodb://fixture.invalid/amperaa_staging"},
    {"MONGO_URL": "mongodb://u:p@fixture.invalid/amperaa_staging?authSource=amperaa_production"},
    {"MONGO_URL": "mongodb://u:p@fixture.invalid/amperaa_staging?AUTHSOURCE=amperaa_production"},
    {"ENVIRONMENT": "development"}, {"DEPLOYMENT_TARGET": "local"}, {"DEPLOYMENT_TARGET": "production"}])
def test_render_refuses_unsafe_database_and_modes(change):
    with patch.dict(os.environ, {**STAGING, **change}, clear=True), pytest.raises(ValueError):
        config.validate_database_target()


def test_render_missing_explicit_modes_and_public_development_fail_closed():
    with patch.dict(os.environ, {"RENDER": "true"}, clear=True):
        assert production()  # Public hosting cannot weaken cookie/CORS policy.
        with pytest.raises(ValueError): config.validate_database_target()
    with patch.dict(os.environ, {"ENVIRONMENT": "production", "RENDER": "true"}, clear=True):
        with pytest.raises(ValueError): config.validate_database_target()
    with patch.dict(os.environ, STAGING, clear=True):
        config.validate_database_target()


def test_core_refuses_production_database_before_client_construction():
    import mongo_driver
    factory = Mock()
    with patch.dict(os.environ, {**STAGING, "DB_NAME": "amperaa_production"}, clear=True), patch.object(mongo_driver, "create_client", factory):
        with pytest.raises(ValueError):
            runpy.run_path(str(Path(__file__).resolve().parents[1] / "core.py"))
    factory.assert_not_called()


def test_legacy_production_migration_tools_do_not_read_environment_files_on_staging():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "migrations"))
    import fresh_start
    with patch.dict(os.environ, STAGING, clear=True), patch.object(fresh_start, "dotenv_values") as load:
        with pytest.raises(ValueError): fresh_start.config()
        load.assert_not_called()


def database_with(privileges, authenticated=True, replica=True):
    return SimpleNamespace(name="amperaa_staging", command=AsyncMock(side_effect=[
        {"setName": "synthetic-replica"} if replica else {},
        {"authInfo": {"authenticatedUsers": [{"user": "synthetic"}] if authenticated else [],
                      "authenticatedUserPrivileges": privileges}}]))


@pytest.mark.parametrize("resource", [{"db": "amperaa_production", "collection": ""}, {"db": "", "collection": ""},
    {"anyResource": True}, {"cluster": True}, {"db": "another_database", "collection": "users"}])
def test_staging_rejects_credentials_with_any_privilege_outside_its_database(resource):
    database = database_with([{"resource": {"db": "amperaa_staging", "collection": ""}, "actions": ["find", "insert"]},
                              {"resource": resource, "actions": ["find"]}])
    with patch.dict(os.environ, STAGING, clear=True), pytest.raises(ValueError):
        asyncio.run(config.validate_database_access(database))


def test_staging_accepts_only_authenticated_scoped_transaction_capable_database():
    privilege = [{"resource": {"db": "amperaa_staging", "collection": ""}, "actions": ["find", "insert"]}]
    with patch.dict(os.environ, STAGING, clear=True):
        database = database_with(privilege)
        asyncio.run(config.validate_database_access(database))
        assert database.command.await_count == 2
        for invalid in (database_with(privilege, authenticated=False), database_with(privilege, replica=False), database_with([])):
            with pytest.raises(ValueError): asyncio.run(config.validate_database_access(invalid))
        database = database_with(privilege)
        database.name = "amperaa_production"
        with pytest.raises(ValueError): asyncio.run(config.validate_database_access(database))
        database.command.assert_not_awaited()


def test_staging_blocks_live_payment_keys_and_routes_email_only_to_test_recipient():
    with patch.dict(os.environ, STAGING, clear=True):
        config.validate_staging_integrations()  # Providers disabled by default.
        with patch.dict(os.environ, {"RAZORPAY_KEY_ID": "rzp_live_synthetic", "RAZORPAY_KEY_SECRET": "synthetic-secret"}):
            with pytest.raises(ValueError): config.validate_staging_integrations()
        with patch.dict(os.environ, {"RAZORPAY_KEY_ID": "rzp_test_synthetic", "RAZORPAY_KEY_SECRET": "synthetic-secret"}):
            config.validate_staging_integrations()
        with patch.dict(os.environ, {"RESEND_API_KEY": "synthetic-email-key"}):
            with pytest.raises(ValueError): config.validate_staging_integrations()
            with patch.dict(os.environ, {"STAGING_EMAIL_RECIPIENT": "staging-inbox@example.com"}):
                config.validate_staging_integrations()
                assert config.recovery_recipient("any-user@example.com") == "staging-inbox@example.com"


def test_staging_storage_requires_a_separate_bucket_and_complete_configuration():
    values = {"R2_ACCOUNT_ID": "synthetic-account", "R2_ACCESS_KEY_ID": "synthetic-access", "R2_SECRET_ACCESS_KEY": "synthetic-secret",
              "R2_PUBLIC_URL": "https://staging-media.example.com", "R2_BUCKET": "amperaa-production"}
    with patch.dict(os.environ, {**STAGING, **values}, clear=True):
        with pytest.raises(ValueError): config.validate_staging_integrations()
        os.environ["R2_BUCKET"] = "amperaa-staging"
        config.validate_staging_integrations()


def test_local_development_on_staging_keeps_integration_isolation():
    with patch.dict(os.environ, {"ENVIRONMENT": "development", "DEPLOYMENT_TARGET": "local", "DB_NAME": "amperaa_staging"}, clear=True):
        assert config.staging_database()
        with patch.dict(os.environ, {"RAZORPAY_KEY_ID": "rzp_live_synthetic", "RAZORPAY_KEY_SECRET": "synthetic-secret"}):
            with pytest.raises(ValueError): config.validate_staging_integrations()
        with patch.dict(os.environ, {"STAGING_EMAIL_RECIPIENT": "staging-inbox@example.com"}):
            assert config.recovery_recipient("original@example.com") == "staging-inbox@example.com"


def test_copied_production_google_tokens_are_not_reused_in_staging():
    from datetime import timedelta
    from fastapi import HTTPException
    import core
    import routes_v3_super as google
    connection = {"access_token": "synthetic-provider-token", "expires_at": core.now() + timedelta(hours=1)}
    database = SimpleNamespace(gbp_connections=SimpleNamespace(find_one=AsyncMock(return_value=connection)))
    with patch.dict(os.environ, STAGING, clear=True), patch.object(google, "db", database), patch.object(google.httpx, "AsyncClient") as network:
        with pytest.raises(HTTPException) as error:
            asyncio.run(google.gbp_token("synthetic-store"))
        assert error.value.status_code == 409
        network.assert_not_called()
        connection["deployment_scope"] = "staging"
        assert asyncio.run(google.gbp_token("synthetic-store"))[1] == "synthetic-provider-token"
        network.assert_not_called()


@pytest.mark.skipif(os.environ.get("RUN_REVIEW_DB_TESTS") != "1", reason="Explicit isolated database opt-in required")
def test_synthetic_seed_is_idempotent_on_a_task_owned_local_replica():
    from pymongo import AsyncMongoClient
    from uuid import uuid4
    import core
    import seed_staging
    import seed as base_seed
    import maintenance
    async def case():
        client = AsyncMongoClient(os.environ["MONGO_URL"], serverSelectionTimeoutMS=2000)
        database = client["amperaa_staging"]
        owner = uuid4().hex
        created = False
        try:
            # This fixed staging name is allowed only on the dedicated test replica,
            # and is never touched if another test/operator already owns it.
            assert (await client.admin.command("hello")).get("setName") in ("workflow_tests", "ci-tests")
            assert "amperaa_staging" not in await client.list_database_names()
            await database.settings.insert_one({"_id": "synthetic_seed_test_owner", "owner": owner})
            created = True
            with patch.object(base_seed, "db", database):
                await base_seed.ensure_indexes()
            await database.migrations.insert_one({"_id": f"{maintenance.VERSION}:indexes", "complete": True})
            password = "Synthetic-workflow-test-only-1234"
            with patch.dict(os.environ, STAGING, clear=True), patch.object(seed_staging, "validate_database_access", AsyncMock()):
                first = await seed_staging.seed(database, password)
                original = await database.users.find_one({"email": "staging-owner@example.com"})
                assert core.verify_password(password, original["password_hash"])
                assert await seed_staging.seed(database, password) == first
                assert (await database.users.find_one({"email": "staging-owner@example.com"}))["password_hash"] == original["password_hash"]
            for collection, count in {"users": 3, "stores": 1, "review_templates": 5, "bookings": 1, "menu_items": 1}.items():
                assert await database[collection].count_documents({}) == count
        finally:
            if created and await database.settings.find_one({"_id": "synthetic_seed_test_owner", "owner": owner}):
                await client.drop_database("amperaa_staging")
            await client.close()
    asyncio.run(case())
