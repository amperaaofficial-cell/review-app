"""Small migration boundary supporting PyMongo Async and the Motor rollback.

Aggregate/session context creation differs between the two drivers. Ordinary
queries retain their native cursor and result types; no query rewriting occurs.
"""
import inspect
import os


def create_client(uri, **options):
    driver = os.environ.get("MONGO_DRIVER", "pymongo_async")
    if driver == "pymongo_async":
        from pymongo import AsyncMongoClient
        return AsyncMongoClient(uri, **options)
    if driver == "motor":
        from motor.motor_asyncio import AsyncIOMotorClient
        return AsyncIOMotorClient(uri, **options)
    raise ValueError("MONGO_DRIVER must be pymongo_async or motor")


async def aggregate_cursor(collection, *args, **kwargs):
    result = collection.aggregate(*args, **kwargs)
    return await result if inspect.isawaitable(result) else result


async def database_session(client):
    result = client.start_session()
    return await result if inspect.isawaitable(result) else result


async def transaction_context(session):
    result = session.start_transaction()
    return await result if inspect.isawaitable(result) else result


async def close_client(client):
    result = client.close()
    if inspect.isawaitable(result):
        await result
