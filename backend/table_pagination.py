"""Bounded list queries shared by console tables; legacy picker responses stay arrays."""
from fastapi import HTTPException
from core import ser


def table_window(page, size):
    if not isinstance(page, int) or page < 1 or not isinstance(size, int) or not 1 <= size <= 100:
        raise HTTPException(422, "Choose a page of at least 1 and between 1 and 100 rows")
    return (page - 1) * size, size


async def table_find(collection, scope, sort, page=None, size=20, legacy_limit=100, projection=None):
    if page is not None:
        skip, size = table_window(page, size)
    else:
        skip, size = 0, legacy_limit
    ordering = list(sort)
    if not any(key == "_id" for key, _ in ordering):
        ordering.append(("_id", -1))
    cursor = collection.find(scope, projection) if projection is not None else collection.find(scope)
    rows = await cursor.sort(ordering).skip(skip).limit(size).to_list(size)
    total = await collection.count_documents(scope) if page is not None else None
    return rows, total


def table_result(rows, total, page, size):
    return ser(rows) if page is None else {"items": ser(rows), "total": total, "page": page, "size": size}
