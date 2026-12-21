import io
import os
import uuid
from typing import Optional
import boto3
from botocore.config import Config
from PIL import Image, UnidentifiedImageError
from fastapi import APIRouter, Request, Depends, HTTPException, UploadFile, File, Form
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from core import db, now, ser, oid, require_roles, store_access, require_feature, require_perm, rate_limit, audit, authorize

router = APIRouter(prefix="/api/media")
staff = require_roles("super_admin", "store_admin")
MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/x-icon": "ico"}
KINDS = {"logo": "edit_branding", "favicon": "edit_branding", "cover": "edit_branding", "information_poster": "edit_branding", "gallery": "edit_branding",
         "payment_qr": "edit_branding", "menu": "manage_menu"}
MAX_BYTES = 5 * 1024 * 1024
PAYMENT_QR_MAX_BYTES = 4 * 1024 * 1024


def r2_configured():
    return all(os.environ.get(k) for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"))


def s3():
    if not r2_configured():
        raise HTTPException(503, "Media storage is not configured. Add R2 credentials to the backend environment.")
    return boto3.client("s3", endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
                        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
                        region_name="auto", config=Config(signature_version="s3v4"))


MAX_SIDE = {"logo": 512, "favicon": 256}


def provider():
    return "r2" if r2_configured() else None


def _webp(img: Image.Image, side: int, *, lossless: bool = False) -> tuple[bytes, int, int]:
    im = img.copy()
    im.thumbnail((side, side))
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA")
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=82, method=4, lossless=lossless)
    return buf.getvalue(), im.width, im.height


def _process(raw: bytes, kind: str):
    try:
        img = Image.open(io.BytesIO(raw))
        if img.width < 32 or img.height < 32 or img.width > 8000 or img.height > 8000 or img.width * img.height > 32_000_000:
            raise HTTPException(422, "Image dimensions exceed the supported limit")
        img.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, "File is not a valid image")
    if img.format not in ("JPEG", "PNG", "WEBP", "AVIF", "ICO"):
        raise HTTPException(422, "Only JPEG, PNG, WebP, AVIF or ICO images are allowed")
    if img.width < 32 or img.height < 32 or img.width > 8000 or img.height > 8000:
        raise HTTPException(422, "Image must be between 32px and 8000px on each side")
    if kind == "payment_qr":
        return _webp(img, max(img.size), lossless=True), _webp(img, 400)
    return _webp(img, MAX_SIDE.get(kind, 1600)), _webp(img, 400)


@router.get("/status")
async def status(user: dict = Depends(staff)):
    return {"configured": provider() is not None, "provider": provider(), "max_bytes": MAX_BYTES, "types": list(MIME)}


def _put_images(store_id, kind, full, thumb):
    client = s3()
    base = f"stores/{store_id}/{kind}/{uuid.uuid4().hex}"
    keys = {"key": f"{base}-full.webp", "thumb_key": f"{base}-thumb.webp"}
    written = []
    try:
        for field, content in (("key", full), ("thumb_key", thumb)):
            client.put_object(Bucket=os.environ["R2_BUCKET"], Key=keys[field], Body=content,
                              ContentType="image/webp", CacheControl="public, max-age=31536000, immutable")
            written.append(keys[field])
    except Exception:
        for key in written:
            try:
                client.delete_object(Bucket=os.environ["R2_BUCKET"], Key=key)
            except Exception:
                pass
        raise HTTPException(503, "Upload failed. Please try again.")
    public = os.environ["R2_PUBLIC_URL"].rstrip("/")
    return {**keys, "url": f"{public}/{keys['key']}", "thumb_url": f"{public}/{keys['thumb_key']}"}


async def save_image(store, user, raw, kind, filename=""):
    if not r2_configured():
        raise HTTPException(503, "Image storage is not configured")
    if kind == "payment_qr" and len(raw) > PAYMENT_QR_MAX_BYTES:
        raise HTTPException(413, "Payment QR image must be 4 MB or smaller")
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "Image must be 5 MB or smaller")
    (full, width, height), (thumb, _, _) = await run_in_threadpool(_process, raw, kind)
    paths = await run_in_threadpool(_put_images, store["_id"], kind, full, thumb)
    doc = {"store_id": store["_id"], "provider": "r2", **paths, "kind": kind,
           "content_type": "image/webp", "size": len(full), "width": width, "height": height,
           "original_filename": filename[:200], "is_deleted": False, "uploaded_by": user["_id"], "created_at": now()}
    doc["_id"] = (await db.media.insert_one(doc)).inserted_id
    return doc


@router.post("/upload")
async def upload(request: Request, store_id: str = Form(...), kind: str = Form(...), file: UploadFile = File(...),
                 user: dict = Depends(staff)):
    await rate_limit(f"upl:{user['_id']}", 40, 600)
    store = await store_access(store_id, user)
    if kind not in KINDS:
        raise HTTPException(422, "Invalid media kind")
    if kind == "payment_qr" and user["role"] != "super_admin":
        require_feature(store, "payment_qr")
    require_perm(store, user, KINDS[kind])
    await authorize(store_id, user, "menu" if kind == "menu" else "branding", "create")
    limit = PAYMENT_QR_MAX_BYTES if kind == "payment_qr" else MAX_BYTES
    doc = await save_image(store, user, await file.read(limit + 1), kind, file.filename or "")
    await audit(user, "media.upload", "media", doc["_id"], store["_id"], {"kind": kind}, request)
    return ser(doc)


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
    if body.kind == "payment_qr":
        raise HTTPException(422, "Use the payment QR image upload")
    require_perm(store, user, KINDS[body.kind])
    await authorize(body.store_id, user, "menu" if body.kind == "menu" else "branding", "create")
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


def validate_stored_image(key, kind):
    """Read bounded bytes and overwrite only with decoded/re-encoded image data."""
    storage = s3()
    try:
        obj = storage.get_object(Bucket=os.environ["R2_BUCKET"], Key=key)
        stream = obj["Body"]
        try:
            raw = stream.read(MAX_BYTES + 1)
        finally:
            stream.close()
        if len(raw) > MAX_BYTES or obj.get("ContentType") not in MIME:
            raise HTTPException(422, "Uploaded object failed validation")
        (content, width, height), _ = _process(raw, kind)
        storage.put_object(Bucket=os.environ["R2_BUCKET"], Key=key, Body=content,
            ContentType="image/webp", CacheControl="public, max-age=31536000, immutable")
        return {"ContentLength": len(content), "ContentType": "image/webp", "width": width, "height": height}
    except HTTPException:
        storage.delete_object(Bucket=os.environ["R2_BUCKET"], Key=key)
        raise
    except Exception:
        raise HTTPException(400, "Upload could not be validated") from None


@router.post("/confirm")
async def confirm(body: ConfirmIn, request: Request, user: dict = Depends(staff)):
    store = await store_access(body.store_id, user)
    if body.kind not in KINDS:
        raise HTTPException(422, "Invalid media kind")
    if body.kind == "payment_qr":
        raise HTTPException(422, "Use the payment QR image upload")
    require_perm(store, user, KINDS[body.kind])
    await authorize(body.store_id, user, "menu" if body.kind == "menu" else "branding", "create")
    prefix = f"stores/{store['_id']}/"
    if not body.key.startswith(prefix) or (body.thumb_key and not body.thumb_key.startswith(prefix)):
        raise HTTPException(403, "Object does not belong to this store")
    if body.key.startswith(prefix + "payment_qr/") or (body.thumb_key or "").startswith(prefix + "payment_qr/"):
        raise HTTPException(403, "Payment QR images cannot be modified through this endpoint")
    head = await run_in_threadpool(validate_stored_image, body.key, body.kind)
    if body.thumb_key:
        await run_in_threadpool(validate_stored_image, body.thumb_key, body.kind)
    base = os.environ["R2_PUBLIC_URL"].rstrip("/")
    doc = {"store_id": store["_id"], "provider": "r2", "key": body.key, "url": f"{base}/{body.key}", "kind": body.kind,
           "thumb_key": body.thumb_key, "thumb_url": f"{base}/{body.thumb_key}" if body.thumb_key else None,
           "content_type": head.get("ContentType"), "size": head["ContentLength"], "width": head["width"],
           "height": head["height"], "uploaded_by": user["_id"], "created_at": now()}
    doc["_id"] = (await db.media.insert_one(doc)).inserted_id
    await audit(user, "media.upload", "media", doc["_id"], store["_id"], {"kind": body.kind}, request)
    return ser(doc)


@router.get("/store/{store_id}")
async def list_media(store_id: str, user: dict = Depends(staff)):
    store = await store_access(store_id, user)
    return ser(await db.media.find({"store_id": store["_id"], "is_deleted": {"$ne": True}}).sort("created_at", -1).to_list(500))


@router.delete("/{mid}")
async def delete_media(mid: str, request: Request, user: dict = Depends(staff)):
    m = await db.media.find_one({"_id": oid(mid)})
    if not m:
        raise HTTPException(404, "Not found")
    store = await store_access(str(m["store_id"]), user)
    if m["kind"] == "payment_qr" and user["role"] != "super_admin":
        require_feature(store, "payment_qr")
    require_perm(store, user, KINDS.get(m["kind"], "edit_branding"))
    await authorize(str(m["store_id"]), user, "menu" if m["kind"] == "menu" else "branding", "delete")
    if m.get("provider") not in (None, "r2"):
        await db.media.update_one({"_id": m["_id"]}, {"$set": {"is_deleted": True, "deleted_at": now()}})
        await audit(user, "media.delete", "media", mid, store["_id"], request=request)
        return {"ok": True}
    client = s3()
    for k in filter(None, [m["key"], m.get("thumb_key")]):
        client.delete_object(Bucket=os.environ["R2_BUCKET"], Key=k)
    await db.media.delete_one({"_id": m["_id"]})
    await audit(user, "media.delete", "media", mid, store["_id"], request=request)
    return {"ok": True}
