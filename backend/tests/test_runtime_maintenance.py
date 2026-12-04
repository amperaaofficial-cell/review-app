import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
import pytest
from pymongo.errors import DuplicateKeyError
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "runtime_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import runtime_config
import maintenance


def test_access_logs_remove_queries_and_receipt_capabilities():
    import logging
    for path in ("/api/gbp/callback?code=synthetic-private-code&state=synthetic-state",
                 "/api/public/stores/test/service-receipts/synthetic-private-token/cancel?token=synthetic-query-token"):
        record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %s',
                                   ("127.0.0.1", "GET", path, "1.1", 200), None)
        assert runtime_config.SafeAccessLog().filter(record)
        assert "synthetic-private" not in record.getMessage()
        assert "synthetic-query" not in record.getMessage()
        assert "?" not in record.getMessage()


def test_safe_logging_configuration_is_idempotent():
    import logging
    logger = logging.getLogger("uvicorn.access")
    previous_filters = list(logger.filters)
    httpx_logger = logging.getLogger("httpx")
    previous_level = httpx_logger.level
    try:
        runtime_config.configure_safe_logging()
        runtime_config.configure_safe_logging()
        assert sum(isinstance(item, runtime_config.SafeAccessLog) for item in logger.filters) == 1
        assert httpx_logger.level == logging.WARNING
    finally:
        logger.filters[:] = previous_filters
        httpx_logger.setLevel(previous_level)


def test_pool_budget_and_timeouts_are_validated():
    with patch.dict(os.environ, {"MONGO_MAX_POOL_SIZE": "7"}):
        assert runtime_config.mongo_options()["maxPoolSize"] == 7
        assert runtime_config.mongo_options()["serverSelectionTimeoutMS"] <= 60000
    with patch.dict(os.environ, {"MONGO_MAX_POOL_SIZE": "0"}), pytest.raises(ValueError):
        runtime_config.mongo_options()


def test_maintenance_checkpoints_and_releases_lease():
    async def acquire(query, update, **kwargs):
        return update["$set"]
    leases = SimpleNamespace(find_one_and_update=AsyncMock(side_effect=acquire), update_one=AsyncMock())
    migrations = SimpleNamespace(find_one=AsyncMock(side_effect=[{"complete": True}, None, None, {"complete": True}]), update_one=AsyncMock())
    database = SimpleNamespace(maintenance_leases=leases, migrations=migrations)
    with patch.object(maintenance, "ensure_indexes", AsyncMock()) as indexes, patch.object(maintenance, "backfill_store_codes", AsyncMock()) as codes, patch.object(maintenance, "migrate_cooldowns", AsyncMock()) as cooldown:
        asyncio.run(maintenance.provision(database))
        indexes.assert_not_awaited()
        codes.assert_awaited_once_with(database)
        cooldown.assert_awaited_once()
        assert migrations.update_one.await_count == 2
        leases.update_one.assert_awaited_once()


def test_competing_maintenance_cannot_start():
    database = SimpleNamespace(maintenance_leases=SimpleNamespace(find_one_and_update=AsyncMock(side_effect=DuplicateKeyError("locked"))))
    with pytest.raises(RuntimeError, match="Another maintenance"):
        asyncio.run(maintenance.provision(database))


def test_startup_has_no_database_provisioning_calls():
    import ast
    source = (Path(__file__).resolve().parents[1] / "server.py").read_text(encoding="utf-8")
    startup = next(node for node in ast.parse(source).body if isinstance(node, ast.AsyncFunctionDef) and node.name == "startup")
    awaited_calls = [node.value.func.id for node in ast.walk(startup)
                     if isinstance(node, ast.Await) and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name)]
    assert awaited_calls == ["validate_database_access"]
    assert not any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                   and node.func.id in ("provision", "ensure_indexes", "seed_all", "migrate_cooldowns", "backfill_store_codes")
                   for node in ast.walk(startup))
