import io
import os
import uuid
from typing import Optional
import boto3
import httpx
from botocore.config import Config
from PIL import Image, UnidentifiedImageError
from fastapi import APIRouter, Request, Depends, HTTPException, UploadFile, File, Form, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from core import db, now, ser, oid, require_roles, store_access, require_perm, rate_limit, audit, authorize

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


STORAGE_URL = ((os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com").rstrip("/") + "/objstore/api/v1/storage"
APP_PREFIX = "amperaa-review"
MAX_SIDE = {"logo": 512, "favicon": 256}
_storage_key = None


def emergent_configured():
    return bool(os.environ.get("EMERGENT_LLM_KEY"))


def provider():
    return "r2" if r2_configured() else "emergent" if emergent_configured() else None


async def _key(force=False):
    global _storage_key
    if _storage_key and not force:
        return _storage_key
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(f"{STORAGE_URL}/init", json={"emergent_key": os.environ["EMERGENT_LLM_KEY"]})
    if r.status_code != 200:
        raise HTTPException(503, "Media storage is temporarily unavailable")
    _storage_key = r.json()["storage_key"]
    return _storage_key


async def _storage(method, path, **kw):
    for attempt in (0, 1):
        key = await _key(force=attempt == 1)
        async with httpx.AsyncClient(timeout=120) as c:
            r = await c.request(method, f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, **kw.pop("headers", {})}, **kw)
        if r.status_code != 404 or method != "GET" or attempt == 1:
            return r
    return r


def _webp(img: Image.Image, side: int) -> tuple[bytes, int, int]:
    im = img.copy()
    im.thumbnail((side, side))
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA")
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=82, method=4)
    return buf.getvalue(), im.width, im.height


def _process(raw: bytes, kind: str):
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, "File is not a valid image")
    if img.format not in ("JPEG", "PNG", "WEBP", "AVIF", "ICO"):
        raise HTTPException(422, "Only JPEG, PNG, WebP, AVIF or ICO images are allowed")
    if img.width < 32 or img.height < 32 or img.width > 8000 or img.height > 8000:
        raise HTTPException(422, "Image must be between 32px and 8000px on each side")
    return _webp(img, MAX_SIDE.get(kind, 1600)), _webp(img, 400)


@router.get("/status")
async def status(user: dict = Depends(staff)):
    return {"configured": provider() is not None, "provider": provider(), "max_bytes": MAX_BYTES, "types": list(MIME)}


@router.post("/upload")
async def upload(request: Request, store_id: str = Form(...), kind: str = Form(...), file: UploadFile = File(...),
                 user: dict = Depends(staff)):
    if provider() != "emergent":
        raise HTTPException(400, "Direct upload is only used with built-in storage")
    await rate_limit(f"upl:{user['_id']}", 40, 600)
    store = await store_access(store_id, user)
    if kind not in KINDS:
        raise HTTPException(422, "Invalid media kind")
    require_perm(store, user, KINDS[kind])
    await authorize(store_id, user, "menu" if kind == "menu" else "branding", "create")
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "Image must be 5 MB or smaller")
    (full, w, h), (thumb, _, _) = await run_in_threadpool(_process, raw, kind)
    base = f"{APP_PREFIX}/stores/{store['_id']}/{kind}/{uuid.uuid4().hex}"
    paths = {}
    for variant, data in (("full", full), ("thumb", thumb)):
        r = await _storage("PUT", f"{base}-{variant}.webp", content=data, headers={"Content-Type": "image/webp"})
        if r.status_code != 200:
            raise HTTPException(503, "Upload to storage failed. Please try again.")
        paths[variant] = r.json()["path"]
    doc = {"store_id": store["_id"], "provider": "emergent", "key": paths["full"], "thumb_key": paths["thumb"],
           "url": f"/api/media/file/{paths['full']}", "thumb_url": f"/api/media/file/{paths['thumb']}",
           "kind": kind, "content_type": "image/webp", "size": len(full), "width": w, "height": h,
           "original_filename": (file.filename or "")[:200], "is_deleted": False, "uploaded_by": user["_id"], "created_at": now()}
    doc["_id"] = (await db.media.insert_one(doc)).inserted_id
    await audit(user, "media.upload", "media", doc["_id"], store["_id"], {"kind": kind}, request)
    return ser(doc)


@router.get("/file/{path:path}")
async def serve_file(path: str):
    m = await db.media.find_one({"$or": [{"key": path}, {"thumb_key": path}], "provider": "emergent", "is_deleted": False}, {"_id": 1})
    if not m:
        raise HTTPException(404, "File not found")
    r = await _storage("GET", path)
    if r.status_code != 200:
        raise HTTPException(404, "File not found")
    return Response(content=r.content, media_type="image/webp",
                    headers={"Cache-Control": "public, max-age=31536000, immutable"})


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


@router.post("/confirm")
async def confirm(body: ConfirmIn, request: Request, user: dict = Depends(staff)):
    store = await store_access(body.store_id, user)
    if body.kind not in KINDS:
        raise HTTPException(422, "Invalid media kind")
    require_perm(store, user, KINDS[body.kind])
    await authorize(body.store_id, user, "menu" if body.kind == "menu" else "branding", "create")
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
    return ser(await db.media.find({"store_id": store["_id"], "is_deleted": {"$ne": True}}).sort("created_at", -1).to_list(500))


@router.delete("/{mid}")
async def delete_media(mid: str, request: Request, user: dict = Depends(staff)):
    m = await db.media.find_one({"_id": oid(mid)})
    if not m:
        raise HTTPException(404, "Not found")
    store = await store_access(str(m["store_id"]), user)
    require_perm(store, user, KINDS.get(m["kind"], "edit_branding"))
    await authorize(str(m["store_id"]), user, "menu" if m["kind"] == "menu" else "branding", "delete")
    if m.get("provider") == "emergent":
        await db.media.update_one({"_id": m["_id"]}, {"$set": {"is_deleted": True, "deleted_at": now()}})
        await audit(user, "media.delete", "media", mid, store["_id"], request=request)
        return {"ok": True}
    client = s3()
    for k in filter(None, [m["key"], m.get("thumb_key")]):
        client.delete_object(Bucket=os.environ["R2_BUCKET"], Key=k)
    await db.media.delete_one({"_id": m["_id"]})
    await audit(user, "media.delete", "media", mid, store["_id"], request=request)
    return {"ok": True}
