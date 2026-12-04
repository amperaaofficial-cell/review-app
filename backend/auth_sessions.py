"""Hashed refresh records and revocable session families; raw JWTs are not stored."""
import hashlib
import secrets
from datetime import timedelta
import jwt
from fastapi import HTTPException
from pymongo import ReturnDocument
from core import db, now, aware, _secret, JWT_ALG, REFRESH_DAYS


def fingerprint(token):
    return hashlib.sha256(token.encode()).hexdigest()


async def create_refresh(user, family=None, expires_at=None):
    ts = now()
    family = family or secrets.token_urlsafe(32)
    expiry = aware(expires_at) if expires_at else ts + timedelta(days=REFRESH_DAYS)
    claims = {"sub": str(user["_id"]), "type": "refresh", "ver": user.get("token_version", 0),
              "sid": family, "jti": secrets.token_urlsafe(32), "exp": int(expiry.timestamp())}
    token = jwt.encode(claims, _secret(), algorithm=JWT_ALG)
    await db.refresh_tokens.insert_one({"_id": fingerprint(token), "user_id": user["_id"], "family": family,
        "claims": claims, "used": False, "expires_at": expiry, "created_at": ts})
    await db.auth_sessions.update_one({"_id": family}, {"$setOnInsert": {"user_id": user["_id"],
        "revoked": False, "created_at": ts, "expires_at": expiry}}, upsert=True)
    return token, family


async def revoke_family(family, user_id=None):
    scope = {"_id": family}
    if user_id is not None:
        scope["user_id"] = user_id
    await db.auth_sessions.update_one(scope, {"$set": {"revoked": True, "revoked_at": now()}})


async def rotate_refresh(token, claims, user):
    family = claims.get("sid")
    if not family:
        # Explicit legacy cutoff: old stateless refresh JWTs require sign-in.
        raise HTTPException(401, "Please sign in again")
    session = await db.auth_sessions.find_one({"_id": family, "user_id": user["_id"], "revoked": False, "expires_at": {"$gt": now()}})
    if not session:
        raise HTTPException(401, "Session revoked")
    previous = await db.refresh_tokens.find_one_and_update({"_id": fingerprint(token), "family": family,
        "used": False, "expires_at": {"$gt": now()}}, {"$set": {"used": True, "used_at": now()}}, return_document=ReturnDocument.BEFORE)
    if not previous:
        reused = await db.refresh_tokens.find_one({"_id": fingerprint(token), "family": family})
        # A short overlap permits another tab's in-flight refresh to finish. It
        # receives the same successor, never another independent token branch.
        if reused and reused.get("successor") and reused.get("used_at") and aware(reused["used_at"]) > now() - timedelta(seconds=5):
            successor = await db.refresh_tokens.find_one({"_id": reused["successor"], "used": False})
            if successor:
                return jwt.encode(successor["claims"], _secret(), algorithm=JWT_ALG), family
        if reused and reused.get("used_at") and aware(reused["used_at"]) > now() - timedelta(seconds=5):
            raise HTTPException(409, "Session renewal is already in progress")
        await revoke_family(family, user["_id"])
        raise HTTPException(401, "Refresh reuse detected; please sign in again")
    successor, _ = await create_refresh(user, family, session["expires_at"])
    await db.refresh_tokens.update_one({"_id": fingerprint(token)}, {"$set": {"successor": fingerprint(successor)}})
    return successor, family
