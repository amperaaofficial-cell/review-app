import os
import uuid
from typing import Optional
import boto3
from botocore.config import Config
from fastapi import APIRouter, Request, Depends, HTTPException
from pydantic import BaseModel, Field

from core import db, now, ser, oid, require_roles, store_access, require_perm, rate_limit, audit

router = APIRouter(prefix="/api/media")
staff = require_roles("super_admin", "store_admin")
MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/x-icon": "ico"}
KINDS = {"logo": "edit_branding", "favicon": "edit_branding", "cover": "edit_branding", "gallery": "edit_branding",
         "menu": "manage_menu"}
MAX_BYTES = 5 * 1024 * 1024


def r2_configured():
    return all(os.environ.get(k) for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"))


def s3():
    if not r2_configured():
        raise HTTPException(503, "Media storage is not configured. Add R2 credentials to the backend environment.")
    return boto3.client("s3", endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
                        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
                        region_name="auto", config=Config(signature_version="s3v4"))


@router.get("/status")
async def status(user: dict = Depends(staff)):
    return {"configured": r2_configured(), "max_bytes": MAX_BYTES, "types": list(MIME)}


class PresignIn(BaseModel):
    store_id: str
    kind: str
    content_type: str
    size: int = Field(gt=0)
    width: int = Field(gt=0, le=6000)
    height: int = Field(gt=0, le=6000)
    variant: Optional[str] = Field(default="full", max_length=10)


@router.post("/presign")
async def presign(body: PresignIn, request: Request, user: dict = Depends(staff)):
    await rate_limit(f"upl:{user['_id']}", 40, 600)
    store = await store_access(body.store_id, user)
    if body.kind not in KINDS:
        raise HTTPException(422, "Invalid media kind")
    require_perm(store, user, KINDS[body.kind])
    if body.content_type not in MIME:
        raise HTTPException(422, "Only JPEG, PNG, WebP, AVIF or ICO images are allowed")
    if body.size > MAX_BYTES:
        raise HTTPException(413, "Image must be 5 MB or smaller")
    key = f"stores/{store['_id']}/{body.kind}/{uuid.uuid4().hex}-{body.variant}.{MIME[body.content_type]}"
    url = s3().generate_presigned_url("put_object", Params={"Bucket": os.environ["R2_BUCKET"], "Key": key,
                                                            "ContentType": body.content_type}, ExpiresIn=300)
    return {"upload_url": url, "key": key, "public_url": f"{os.environ['R2_PUBLIC_URL'].rstrip('/')}/{key}"}


class ConfirmIn(BaseModel):
    store_id: str
    key: str
    kind: str
    width: int
    height: int
    thumb_key: Optional[str] = None


@router.post("/confirm")
async def confirm(body: ConfirmIn, request: Request, user: dict = Depends(staff)):
    store = await store_access(body.store_id, user)
    prefix = f"stores/{store['_id']}/"
    if not body.key.startswith(prefix) or (body.thumb_key and not body.thumb_key.startswith(prefix)):
        raise HTTPException(403, "Object does not belong to this store")
    client = s3()
    try:
        head = client.head_object(Bucket=os.environ["R2_BUCKET"], Key=body.key)
    except Exception:
        raise HTTPException(400, "Upload not found in storage")
    if head["ContentLength"] > MAX_BYTES or head.get("ContentType") not in MIME:
        client.delete_object(Bucket=os.environ["R2_BUCKET"], Key=body.key)
        raise HTTPException(422, "Uploaded object failed validation and was removed")
    base = os.environ["R2_PUBLIC_URL"].rstrip("/")
    doc = {"store_id": store["_id"], "key": body.key, "url": f"{base}/{body.key}", "kind": body.kind,
           "thumb_key": body.thumb_key, "thumb_url": f"{base}/{body.thumb_key}" if body.thumb_key else None,
           "content_type": head.get("ContentType"), "size": head["ContentLength"], "width": body.width,
           "height": body.height, "uploaded_by": user["_id"], "created_at": now()}
    doc["_id"] = (await db.media.insert_one(doc)).inserted_id
    await audit(user, "media.upload", "media", doc["_id"], store["_id"], {"kind": body.kind}, request)
    return ser(doc)


@router.get("/store/{store_id}")
async def list_media(store_id: str, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    return ser(await db.media.find({"store_id": store["_id"]}).sort("created_at", -1).to_list(500))


@router.delete("/{mid}")
async def delete_media(mid: str, request: Request, user: dict = Depends(staff)):
    m = await db.media.find_one({"_id": oid(mid)})
    if not m:
        raise HTTPException(404, "Not found")
    store = await store_access(str(m["store_id"]), user)
    require_perm(store, user, KINDS.get(m["kind"], "edit_branding"))
    client = s3()
    for k in filter(None, [m["key"], m.get("thumb_key")]):
        client.delete_object(Bucket=os.environ["R2_BUCKET"], Key=k)
    await db.media.delete_one({"_id": m["_id"]})
    await audit(user, "media.delete", "media", mid, store["_id"], request=request)
    return {"ok": True}
