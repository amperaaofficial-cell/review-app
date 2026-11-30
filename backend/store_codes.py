"""Four-digit store references, protected by a database unique index."""
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

FIRST_STORE_CODE = 1001
LAST_STORE_CODE = 9999
CODE_INDEX = "unique_store_code"


def is_store_code_conflict(error):
    return "store_code" in (error.details or {}).get("keyPattern", {}) or CODE_INDEX in str(error)


def store_conflict_message(error):
    return "That store code is already in use. Choose another four-digit code." if is_store_code_conflict(error) else "That slug is already in use"


def codes_exhausted():
    return HTTPException(409, "All store codes from 1001 to 9999 are in use")


async def available_store_codes(database):
    # There are only 8,999 possible values; read code fields, never full stores.
    rows = await database.stores.find({"store_code": {"$gte": FIRST_STORE_CODE, "$lte": LAST_STORE_CODE}}, {"store_code": 1, "_id": 0}).to_list(LAST_STORE_CODE - FIRST_STORE_CODE + 1)
    used = {row["store_code"] for row in rows}
    return (code for code in range(FIRST_STORE_CODE, LAST_STORE_CODE + 1) if code not in used)


async def insert_store_with_code(database, document):
    if document.get("store_code") is not None:
        return (await database.stores.insert_one(document)).inserted_id
    for code in await available_store_codes(database):
        document["store_code"] = code
        try:
            return (await database.stores.insert_one(document)).inserted_id
        except DuplicateKeyError as error:
            # Another creator or a manual edit may have taken this candidate.
            if not is_store_code_conflict(error):
                raise
    raise codes_exhausted()


async def backfill_store_codes(database):
    """Idempotent: preserve assigned codes; fill missing values oldest first."""
    codes = await available_store_codes(database)
    cursor = database.stores.find({"store_code": None}, {"_id": 1}).sort([("created_at", 1), ("_id", 1)])
    async for store in cursor:
        for code in codes:
            try:
                await database.stores.update_one({"_id": store["_id"], "store_code": None}, {"$set": {"store_code": code}})
                break
            except DuplicateKeyError as error:
                if not is_store_code_conflict(error):
                    raise
        else:
            # A concurrent startup may already have completed this store.
            if await database.stores.find_one({"_id": store["_id"], "store_code": None}, {"_id": 1}):
                raise codes_exhausted()
