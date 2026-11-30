"""Retry idempotent startup index creation after transient MongoDB disconnects."""
import asyncio
import logging

from pymongo.errors import AutoReconnect

logger = logging.getLogger(__name__)


async def ensure_indexes_with_retry(ensure_indexes, attempts=4):
    for attempt in range(1, attempts + 1):
        try:
            await ensure_indexes()
            return
        except AutoReconnect:
            if attempt == attempts:
                logger.error(
                    "MongoDB index setup failed after %s attempts. Check database availability, "
                    "network connectivity and the Atlas IP access list before restarting.",
                    attempts,
                )
                raise
            delay = 2 ** (attempt - 1)
            logger.warning(
                "MongoDB disconnected during index setup (attempt %s/%s); retrying in %ss.",
                attempt, attempts, delay,
            )
            await asyncio.sleep(delay)
