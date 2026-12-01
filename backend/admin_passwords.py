"""Password resets scoped by the caller before changing an account."""
from fastapi import HTTPException
from pydantic import BaseModel, Field
from core import hash_password, now, audit, rate_limit


class PasswordResetIn(BaseModel):
    password: str = Field(min_length=8, max_length=200)


async def reset_password(database, scope, body, actor, request, store_id):
    await rate_limit(f"admin-password:{actor['_id']}", 10, 600)
    result = await database.users.update_one(scope, {"$set": {
        "password_hash": hash_password(body.password), "password_changed_at": now()}, "$inc": {"token_version": 1}})
    if not result.matched_count:
        raise HTTPException(404, "Account not found")
    await database.password_resets.delete_many({"user_id": scope["_id"]})
    await audit(actor, "account.password_reset", "user", scope["_id"], store_id, request=request)
    return {"ok": True}
