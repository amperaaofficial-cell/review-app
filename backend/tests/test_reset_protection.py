import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "reset_protection_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reset_protection import reset_maintenance_response
import seed


class ResetProtectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_managed_bootstrap_never_recreates_environment_demo_data(self):
        db = SimpleNamespace(settings=SimpleNamespace(find_one=AsyncMock(return_value={"_id": "global"})))
        with patch.object(seed, "db", db), patch.object(seed, "upsert_user", AsyncMock()) as upsert:
            await seed.seed_all()
        upsert.assert_not_awaited()

    async def test_maintenance_blocks_api_reads_and_writes_but_keeps_health_available(self):
        db = SimpleNamespace(settings=SimpleNamespace(find_one=AsyncMock(return_value={"_id": "global"})))
        response = await reset_maintenance_response(db, "/api/auth/login")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["retry-after"], "60")
        self.assertIsNone(await reset_maintenance_response(db, "/api/health"))
        self.assertIsNone(await reset_maintenance_response(db, "/s/cafe"))

    async def test_normal_api_requests_continue_when_no_reset_is_running(self):
        db = SimpleNamespace(settings=SimpleNamespace(find_one=AsyncMock(return_value=None)))
        self.assertIsNone(await reset_maintenance_response(db, "/api/public/stores/cafe"))
