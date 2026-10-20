from datetime import timedelta
from fastapi import APIRouter, Request, Response, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import DuplicateKeyError

from core import (db, now, ser, hash_password, verify_password, set_auth_cookies, clear_auth_cookies,
                  current_user, decode, oid, rate_limit, client_ip, audit)

router = APIRouter(prefix="/api/auth")


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    name: str = Field(min_length=1, max_length=80)


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=200)


async def user_payload(user: dict) -> dict:
    out = ser(user)
    if user["role"] == "store_admin":
        ms = await db.store_memberships.find({"user_id": user["_id"]}).to_list(100)
        stores = await db.stores.find({"_id": {"$in": [m["store_id"] for m in ms]}},
                                      {"name": 1, "slug": 1, "logo_url": 1, "status": 1}).to_list(100)
        out["stores"] = ser(stores)
    return out


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    email = body.email.lower()
    ip = client_ip(request)
    await rate_limit(f"login:{ip}", 30, 60)
    ident = f"{ip}:{email}"
    att = await db.login_attempts.find_one({"_id": ident})
    if att and att.get("count", 0) >= 5 and att.get("locked_until") and att["locked_until"].replace(tzinfo=None) > now().replace(tzinfo=None):
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(body.password, user["password_hash"]):
        await db.login_attempts.update_one(
            {"_id": ident}, {"$inc": {"count": 1}, "$set": {"locked_until": now() + timedelta(minutes=15),
                                                          "expires_at": now() + timedelta(minutes=15)}}, upsert=True)
        raise HTTPException(401, "Invalid email or password")
    if not user.get("active", True):
        raise HTTPException(403, "Account disabled")
    await db.login_attempts.delete_one({"_id": ident})
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"last_login_at": now()}})
    set_auth_cookies(response, user)
    return await user_payload(user)


@router.post("/register")
async def register(body: RegisterIn, request: Request, response: Response):
    await rate_limit(f"register:{client_ip(request)}", 10, 3600)
    doc = {"email": body.email.lower(), "name": body.name.strip(), "password_hash": hash_password(body.password),
           "role": "customer", "active": True, "token_version": 0, "created_at": now()}
    try:
        r = await db.users.insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(409, "An account with this email already exists")
    doc["_id"] = r.inserted_id
    set_auth_cookies(response, doc)
    return ser(doc)


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(401, "Not authenticated")
    p = decode(token, "refresh")
    user = await db.users.find_one({"_id": oid(p["sub"])})
    if not user or user.get("token_version", 0) != p.get("ver", 0) or not user.get("active", True):
        clear_auth_cookies(response)
        raise HTTPException(401, "Invalid session")
    set_auth_cookies(response, user)
    return {"ok": True}


@router.post("/logout")
async def logout(response: Response):
    clear_auth_cookies(response)
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    return await user_payload(user)


@router.post("/change-password")
async def change_password(body: PasswordIn, request: Request, response: Response, user: dict = Depends(current_user)):
    full = await db.users.find_one({"_id": user["_id"]})
    if not verify_password(body.current_password, full["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    ver = full.get("token_version", 0) + 1
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"password_hash": hash_password(body.new_password),
                                                            "token_version": ver, "password_changed_at": now()}})
    full["token_version"] = ver
    set_auth_cookies(response, full)
    await audit(user, "password.change", "user", user["_id"], request=request)
    return {"ok": True}
