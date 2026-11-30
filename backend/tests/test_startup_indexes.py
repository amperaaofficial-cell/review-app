import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from pymongo.errors import AutoReconnect, DuplicateKeyError, OperationFailure

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from startup_indexes import ensure_indexes_with_retry


class StartupIndexTests(unittest.IsolatedAsyncioTestCase):
    async def test_success_does_not_retry_or_delay(self):
        indexes = AsyncMock()
        with patch("startup_indexes.asyncio.sleep", new_callable=AsyncMock) as sleep:
            await ensure_indexes_with_retry(indexes)
        indexes.assert_awaited_once()
        sleep.assert_not_awaited()

    async def test_connection_closed_retries_until_indexes_succeed(self):
        indexes = AsyncMock(side_effect=[AutoReconnect("connection closed"), AutoReconnect("connection closed"), None])
        with patch("startup_indexes.asyncio.sleep", new_callable=AsyncMock) as sleep:
            await ensure_indexes_with_retry(indexes)
        self.assertEqual(indexes.await_count, 3)
        self.assertEqual([call.args[0] for call in sleep.await_args_list], [1, 2])

    async def test_persistent_disconnect_still_aborts_startup(self):
        error = AutoReconnect("connection closed")
        indexes = AsyncMock(side_effect=error)
        with patch("startup_indexes.asyncio.sleep", new_callable=AsyncMock) as sleep:
            with self.assertRaises(AutoReconnect) as result:
                await ensure_indexes_with_retry(indexes)
        self.assertIs(result.exception, error)
        self.assertEqual(indexes.await_count, 4)
        self.assertEqual([call.args[0] for call in sleep.await_args_list], [1, 2, 4])

    async def test_permanent_index_and_auth_errors_are_not_retried(self):
        for error in [DuplicateKeyError("duplicate identity"), OperationFailure("not authorized", code=13)]:
            with self.subTest(error=type(error).__name__):
                indexes = AsyncMock(side_effect=error)
                with patch("startup_indexes.asyncio.sleep", new_callable=AsyncMock) as sleep:
                    with self.assertRaises(type(error)):
                        await ensure_indexes_with_retry(indexes)
                indexes.assert_awaited_once()
                sleep.assert_not_awaited()

    async def test_server_shutdown_cancels_retry_immediately(self):
        indexes = AsyncMock(side_effect=asyncio.CancelledError)
        with patch("startup_indexes.asyncio.sleep", new_callable=AsyncMock) as sleep:
            with self.assertRaises(asyncio.CancelledError):
                await ensure_indexes_with_retry(indexes)
        indexes.assert_awaited_once()
        sleep.assert_not_awaited()
