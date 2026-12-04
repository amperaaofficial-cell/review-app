import hashlib
import os
import secrets
from datetime import timedelta
from typing import Optional
from fastapi import APIRouter, Request, Response, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, EmailStr, Field, field_validator
from pymongo.errors import DuplicateKeyError

from core import (db, now, ser, hash_password, verify_password, set_auth_cookies, clear_auth_cookies,
                  current_user, decode, oid, rate_limit, client_ip, audit, normalize_phone)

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
    # Storage fields never implicitly become API fields.
    allowed = ("_id", "email", "name", "role", "active", "phone", "avatar_url", "created_at", "last_login_at", "google_email")
    out = ser({key: user[key] for key in allowed if key in user})
    out["google_linked"] = bool(user.get("google_sub"))
    out["has_password"] = bool(user.get("password_hash"))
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
    await set_auth_cookies(response, user)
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
    await set_auth_cookies(response, doc)
    return await user_payload(doc)


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    await rate_limit(f"refresh:{client_ip(request)}", 60, 60)
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(401, "Not authenticated")
    p = decode(token, "refresh")
    user = await db.users.find_one({"_id": oid(p["sub"])})
    if not user or user.get("token_version", 0) != p.get("ver", 0) or not user.get("active", True):
        clear_auth_cookies(response)
        raise HTTPException(401, "Invalid session")
    from auth_sessions import rotate_refresh
    replacement, family = await rotate_refresh(token, p, user)
    await set_auth_cookies(response, user, replacement, family)
    return {"ok": True}


@router.post("/logout")
async def logout(request: Request, response: Response):
    from auth_sessions import revoke_family
    token = request.cookies.get("refresh_token") or request.cookies.get("access_token")
    if token:
        try:
            payload = decode(token, "refresh" if request.cookies.get("refresh_token") else "access")
            if payload.get("sid"):
                await revoke_family(payload["sid"], oid(payload["sub"]))
            else:
                await db.users.update_one({"_id": oid(payload["sub"])}, {"$inc": {"token_version": 1}})
        except HTTPException:
            pass
    clear_auth_cookies(response)
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    return await user_payload(user)


@router.get("/session")
async def session_state(request: Request):
    # Anonymous browsing is a successful state, not a failed protected request.
    if not request.cookies.get("access_token") and not request.headers.get("authorization"):
        if request.cookies.get("refresh_token"):
            raise HTTPException(401, "Session renewal required")
        return None
    return await user_payload(await current_user(request))


# ---------- Google Identity Services ----------
# REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH

@router.get("/config")
async def auth_config():
    return {"google_client_id": os.environ.get("GOOGLE_CLIENT_ID") or None,
            "email_recovery": bool(os.environ.get("RESEND_API_KEY"))}


class GoogleIn(BaseModel):
    credential: str = Field(min_length=20, max_length=5000)


def verify_google(credential: str) -> dict:
    cid = os.environ.get("GOOGLE_CLIENT_ID")
    if not cid:
        raise HTTPException(503, "Google sign-in is not configured yet")
    from google.oauth2 import id_token
    from google.auth.transport import requests as greq
    try:
        info = id_token.verify_oauth2_token(credential, greq.Request(), cid)
    except Exception:
        raise HTTPException(401, "Google sign-in could not be verified")
    if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com") or not info.get("email_verified"):
        raise HTTPException(401, "Google account email is not verified")
    return info


@router.post("/google")
async def google_login(body: GoogleIn, request: Request, response: Response):
    await rate_limit(f"glogin:{client_ip(request)}", 20, 60)
    info = await run_in_threadpool(verify_google, body.credential)
    user = await db.users.find_one({"google_sub": info["sub"]})
    if not user:
        if await db.users.find_one({"email": info["email"].lower()}):
            raise HTTPException(409, "An account with this email already exists. Sign in with your password, then link Google from your account page.")
        doc = {"email": info["email"].lower(), "name": (info.get("name") or info["email"].split("@")[0])[:80], "password_hash": "",
               "role": "customer", "active": True, "token_version": 0, "google_sub": info["sub"], "avatar_url": info.get("picture"),
               "created_at": now(), "signup_method": "google"}
        doc["_id"] = (await db.users.insert_one(doc)).inserted_id
        user = doc
    if not user.get("active", True):
        raise HTTPException(403, "Account disabled")
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"last_login_at": now()}})
    await set_auth_cookies(response, user)
    return await user_payload(user)


@router.post("/google/link")
async def google_link(body: GoogleIn, request: Request, user: dict = Depends(current_user)):
    info = await run_in_threadpool(verify_google, body.credential)
    other = await db.users.find_one({"google_sub": info["sub"]})
    if other and other["_id"] != user["_id"]:
        raise HTTPException(409, "This Google account is already linked to another user")
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"google_sub": info["sub"], "google_email": info["email"].lower(), "google_linked_at": now()}})
    await audit(user, "auth.google_link", "user", user["_id"], request=request)
    return {"ok": True, "google_email": info["email"].lower()}


@router.post("/google/unlink")
async def google_unlink(request: Request, user: dict = Depends(current_user)):
    full = await db.users.find_one({"_id": user["_id"]})
    if not full.get("password_hash"):
        raise HTTPException(400, "Set a password before unlinking Google, otherwise you could lose access")
    await db.users.update_one({"_id": user["_id"]}, {"$unset": {"google_sub": "", "google_email": ""}})
    await audit(user, "auth.google_unlink", "user", user["_id"], request=request)
    return {"ok": True}


# ---------- recovery ----------

class ForgotIn(BaseModel):
    email: EmailStr


@router.post("/forgot")
async def forgot(body: ForgotIn, request: Request):
    await rate_limit(f"forgot:{client_ip(request)}", 5, 3600)
    if not os.environ.get("RESEND_API_KEY"):
        raise HTTPException(503, "Email recovery is not configured yet. Please contact the store or Amperaa support to get a reset link.")
    from security_policy import recovery_origin
    origin = await recovery_origin(request, db)
    u = await db.users.find_one({"email": body.email.lower()})
    if u:
        token = secrets.token_urlsafe(32)
        await db.password_resets.insert_one({"token_hash": hashlib.sha256(token.encode()).hexdigest(), "user_id": u["_id"], "used": False,
                                             "expires_at": now() + timedelta(hours=1), "created_at": now()})
        import httpx
        from html import escape
        from deployment_config import recovery_recipient
        safe_url = escape(f"{origin}/reset-password?token={token}", quote=True)
        try:
            async with httpx.AsyncClient(timeout=15) as c:
                delivered = await c.post("https://api.resend.com/emails", headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}"},
                         json={"from": os.environ.get("RESEND_FROM") or "onboarding@resend.dev", "to": [recovery_recipient(u["email"])], "subject": "Reset your password",
                               "html": f"<p>Reset your password: <a href='{safe_url}'>reset link</a> (valid 1 hour).</p>"})
                delivered.raise_for_status()
        except httpx.HTTPError:
            # Keep the same response for registered and unknown email addresses.
            # A failed delivery must not leave a usable unsent reset credential.
            await db.password_resets.delete_one({"token_hash": hashlib.sha256(token.encode()).hexdigest()})
            import logging
            logging.getLogger(__name__).warning("Password recovery delivery unavailable")
    return {"ok": True, "message": "If an account exists, a reset link has been sent."}


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=200)


@router.post("/reset")
async def reset(body: ResetIn, request: Request):
    await rate_limit(f"reset:{client_ip(request)}", 10, 3600)
    r = await db.password_resets.find_one_and_update(
        {"token_hash": hashlib.sha256(body.token.encode()).hexdigest(), "used": False, "expires_at": {"$gt": now()}},
        {"$set": {"used": True, "used_at": now()}})
    if not r:
        raise HTTPException(400, "This reset link is invalid or has expired")
    u = await db.users.find_one({"_id": r["user_id"]})
    if not u or not u.get("active", True):
        raise HTTPException(400, "This reset link is invalid or has expired")
    await db.users.update_one({"_id": u["_id"]}, {"$set": {"password_hash": hash_password(body.password), "password_changed_at": now()},
                                                "$inc": {"token_version": 1}})
    await db.auth_sessions.update_many({"user_id": u["_id"], "revoked": False}, {"$set": {"revoked": True, "revoked_at": now()}})
    await audit(u, "password.reset", "user", u["_id"], request=request)
    return {"ok": True}


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: Optional[str] = Field(default="", max_length=30)

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value):
        normalize_phone(value, allow_empty=True)
        return (value or "").strip()


@router.patch("/profile")
async def profile(body: ProfileIn, user: dict = Depends(current_user)):
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"name": body.name.strip(), "phone": body.phone, "normalized_phone": normalize_phone(body.phone, allow_empty=True)}})
    return {"ok": True}


class AssistanceIn(BaseModel):
    message: str = Field(min_length=3, max_length=1000)
    kind: str = Field(default="assistance", pattern="^(assistance|closure|privacy)$")


@router.post("/account-assistance")
async def account_assistance(body: AssistanceIn, request: Request, user: dict = Depends(current_user)):
    if user["role"] != "customer":
        raise HTTPException(403, "Please use a customer account")
    await rate_limit(f"account-assistance:{user['_id']}", 5, 3600)
    result = await db.notifications.insert_one({"customer_id": user["_id"], "type": "account_assistance", "kind": body.kind,
        "status": "pending", "title": "Account assistance requested", "body": body.message.strip(),
        "read": False, "created_at": now(), "updated_at": now()})
    await audit(user, "account.assistance_request", "notification", result.inserted_id, request=request)
    return {"ok": True, "id": str(result.inserted_id)}


@router.delete("/account")
async def delete_account(user: dict = Depends(current_user)):
    raise HTTPException(409, "Please submit an account assistance, closure or privacy request from Account.")


@router.post("/change-password")
async def change_password(body: PasswordIn, request: Request, response: Response, user: dict = Depends(current_user)):
    full = await db.users.find_one({"_id": user["_id"]})
    if not verify_password(body.current_password, full["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    ver = full.get("token_version", 0) + 1
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"password_hash": hash_password(body.new_password),
                                                            "token_version": ver, "password_changed_at": now()}})
    await db.auth_sessions.update_many({"user_id": user["_id"], "revoked": False}, {"$set": {"revoked": True, "revoked_at": now()}})
    full["token_version"] = ver
    await set_auth_cookies(response, full)
    await audit(user, "password.change", "user", user["_id"], request=request)
    return {"ok": True}


@router.get("/sessions")
async def sessions(user: dict = Depends(current_user)):
    return ser(await db.auth_sessions.find({"user_id": user["_id"], "revoked": False, "expires_at": {"$gt": now()}},
        {"created_at": 1, "expires_at": 1}).sort("created_at", -1).limit(100).to_list(100))


@router.delete("/sessions/{session_id}")
async def revoke_session(session_id: str, user: dict = Depends(current_user)):
    from auth_sessions import revoke_family
    await revoke_family(session_id, user["_id"])
    return {"ok": True}
