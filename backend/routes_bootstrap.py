from mongo_driver import aggregate_cursor
"""Bounded public data. Legacy bootstrap remains available for existing clients."""
import asyncio
import base64
import hashlib
import json
import os
import re
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from core import db, now, ser, oid, current_user, rate_limit, client_ip
from ordering_policy import service_flags
from item_services import item_service_kind
from routes_public import live_store, public_payment_qr, PUBLIC_FIELDS
from review_topics import topic_scope
from ai_provider import ai_configured

async def public_data_limit(request: Request):
    await rate_limit(f"public-data:{client_ip(request)}", 300, 60)


router = APIRouter(prefix="/api", dependencies=[Depends(public_data_limit)])
ITEM_FIELDS = {key: 1 for key in (
    "name", "description", "short_description", "price", "discount_price", "category_id", "catalog_id",
    "image_url", "images", "variants", "translations", "tags", "available", "featured", "bestseller",
    "sort", "service_kind", "max_guests", "amenities", "duration", "unit", "active", "ingredients", "allergens", "sizes", "colors")}
CARD_FIELDS = {key: 1 for key in ("name", "slug", "type", "description", "translations", "image_url", "cover_url", "sort", "active")}
OFFER_FIELDS = {key: 1 for key in ("title", "description", "translations", "image_url", "code", "type", "value",
    "starts_at", "ends_at", "conditions", "per_customer_limit", "points_on_claim", "max_redemptions", "active", "terms", "kind", "eligibility", "product_ids")}


def public_headers(response):
    response.headers["Cache-Control"] = "public, max-age=15, s-maxage=15, stale-while-revalidate=60"


def offers_scope(sid):
    ts = now()
    return {"store_id": sid, "active": True, "$and": [
        {"$or": [{"starts_at": None}, {"starts_at": {"$lte": ts}}]},
        {"$or": [{"ends_at": None}, {"ends_at": {"$gte": ts}}]}]}


async def attach_image_variants(items, sid):
    origin = os.environ.get("R2_PUBLIC_URL", "").rstrip("/")
    urls = {url for item in items for url in [item.get("image_url"), *[image.get("url") for image in item.get("images", [])]]
            if url and origin and url.startswith(origin + "/stores/")}
    if not urls:
        return
    media = await db.media.find({"store_id": sid, "url": {"$in": list(urls)}, "is_deleted": {"$ne": True}},
        {"url": 1, "thumb_url": 1, "width": 1, "height": 1}).to_list(len(urls))
    variants = {row["url"]: {key: row[key] for key in ("thumb_url", "width", "height") if key in row} for row in media}
    for item in items:
        if not item.get("images") and item.get("image_url"):
            item["images"] = [{"url": item["image_url"]}]
        item["images"] = [{**image, **variants.get(image.get("url"), {})} for image in item.get("images", [])]


async def compact_payload(store):
    features, sid = store.get("features") or {}, store["_id"]
    out = {key: store.get(key) for key in PUBLIC_FIELDS}
    out["payment_qr_url"] = await public_payment_qr(store)
    out.update(id=str(sid), features=features, compact=True, service_availability=service_flags(store),
               home_sections=store.get("home_sections") or [{"key": k, "visible": True} for k in
                   ("offers", "featured", "catalogs", "review_cta", "loyalty", "booking", "info")],
               social_links=store.get("social_links", []) if features.get("social_links") else [],
               ai_mode=(store.get("ai") or {}).get("mode", "manual") if features.get("ai_assist") and ai_configured() else "manual")
    if not features.get("reviews"):
        out["google_review_url"] = None
    work, names = [], []
    if features.get("menu_catalog") and not store.get("information_home"):
        names += ["items", "catalogs"]
        work += [db.menu_items.find({"store_id": sid, "active": True}, ITEM_FIELDS).sort([("sort", 1), ("_id", 1)]).limit(8).to_list(8),
                 db.catalogs.find({"store_id": sid, "active": True}, CARD_FIELDS).sort([("sort", 1), ("_id", 1)]).limit(8).to_list(8)]
    if features.get("offers") and not store.get("information_home"):
        names.append("offers")
        work.append(db.offers.find(offers_scope(sid), OFFER_FIELDS).sort("_id", 1).limit(3).to_list(3))
    if features.get("stamp_cards"):
        names.append("stamp_program")
        work.append(db.stamp_programs.find_one({"store_id": sid}, {key: 1 for key in
            ("target", "reward_description", "conditions", "active", "active_from", "active_to")}))
    values = dict(zip(names, await asyncio.gather(*work)))
    items = values.pop("items", [])
    for item in items:
        item["service_kind"] = item_service_kind(item)
    await attach_image_variants(items, sid)
    out.update(ser(values))
    out["menu"] = {"items": ser(items), "categories": []}
    out["loyalty_config"] = {key: (store.get("loyalty_config") or {}).get(key) for key in
        ("points_per_visit", "points_per_100", "birthday_points", "tiers", "milestones")} if features.get("points") else None
    return out


@router.get("/public/stores/{slug}/bootstrap")
async def compact_bootstrap(slug: str, response: Response, request: Request):
    result = await compact_payload(await live_store(slug))
    public_headers(response)
    if result["features"].get("payment_qr"):
        response.headers["Cache-Control"] = "no-store"
    # Content-derived ETag changes with every included feature, not just store edits.
    response.headers["ETag"] = '"' + hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest() + '"'
    if request.headers.get("if-none-match") == response.headers["ETag"]:
        return Response(status_code=304, headers=dict(response.headers))
    return result


@router.get("/public/bootstrap")
async def host_bootstrap(host: str, response: Response, request: Request):
    domain = await db.store_domains.find_one({"hostname": host.lower().split(":")[0], "status": "active"}, {"store_id": 1})
    store = await db.stores.find_one({"_id": domain["store_id"]}, {"slug": 1}) if domain else None
    if not store:
        raise HTTPException(404, "Domain not mapped")
    return await compact_bootstrap(store["slug"], response, request)


@router.get("/public/stores/{slug}/features/{feature}")
async def feature_page(slug: str, feature: str, response: Response, limit: int = Query(24, ge=1, le=100),
                       cursor: str = Query("", max_length=1000), category: str = "", catalog: str = "", search: str = Query("", max_length=120)):
    store = await live_store(slug)
    sid, flags = store["_id"], store.get("features") or {}
    definitions = {"items": ("menu_items", "menu_catalog", ITEM_FIELDS),
        "catalogs": ("catalogs", "menu_catalog", CARD_FIELDS),
        "categories": ("menu_categories", "menu_catalog", {"name": 1, "catalog_id": 1, "sort": 1, "translations": 1}),
        "topics": ("review_topics", "reviews", {"key": 1, "label": 1, "labels": 1, "name": 1, "translations": 1, "sort": 1, "ratings": 1, "prompts": 1, "active": 1}),
        "offers": ("offers", "offers", OFFER_FIELDS)}
    if feature not in definitions:
        raise HTTPException(404, "Unknown feature")
    collection, flag, projection = definitions[feature]
    if not flags.get(flag):
        raise HTTPException(403, "Feature not enabled")
    scope = topic_scope(store) if feature == "topics" else offers_scope(sid) if feature == "offers" else {"store_id": sid, "active": True}
    if feature == "items":
        for key, value in (("category_id", category), ("catalog_id", catalog)):
            if value:
                scope.setdefault("$and", []).append({"$or": [{key: oid(value)}, {key: None}]} if key == "catalog_id" else {key: oid(value)})
        if search:
            scope["name"] = {"$regex": re.escape(search), "$options": "i"}
    binding = hashlib.sha256(json.dumps([str(sid), feature, category, catalog, search]).encode()).hexdigest()
    pipeline = [{"$match": scope}, {"$set": {"_page_sort": {"$ifNull": ["$sort", 0]}}}]
    if cursor:
        try:
            token = json.loads(base64.urlsafe_b64decode(cursor.encode()))
            if token["scope"] != binding or not isinstance(token["sort"], (int, float)):
                raise ValueError()
            last_id = oid(token["id"])
        except Exception:
            raise HTTPException(422, "Invalid page cursor")
        pipeline.append({"$match": {"$expr": {"$or": [{"$gt": ["$_page_sort", token["sort"]]},
            {"$and": [{"$eq": ["$_page_sort", token["sort"]]}, {"$gt": ["$_id", last_id]}]}]}}})
    rows = await (await aggregate_cursor(db[collection], [*pipeline, {"$sort": {"_page_sort": 1, "_id": 1}},
        {"$limit": limit + 1}, {"$project": {**projection, "_page_sort": 1}}])).to_list(limit + 1)
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = base64.urlsafe_b64encode(json.dumps({"scope": binding, "id": str(rows[-1]["_id"]),
        "sort": rows[-1]["_page_sort"]}).encode()).decode() if more else None
    for row in rows:
        row.pop("_page_sort", None)
        if feature == "items":
            row["service_kind"] = item_service_kind(row)
    if feature == "items":
        await attach_image_variants(rows, sid)
    public_headers(response)
    return {"items": ser(rows), "next_cursor": next_cursor}


@router.get("/public/stores/{slug}/items/{item_id}")
async def public_item(slug: str, item_id: str, response: Response):
    store = await live_store(slug)
    if not (store.get("features") or {}).get("menu_catalog"):
        raise HTTPException(403, "Feature not enabled")
    item = await db.menu_items.find_one({"_id": oid(item_id), "store_id": store["_id"], "active": True}, ITEM_FIELDS)
    if not item:
        raise HTTPException(404, "Item not found")
    item["service_kind"] = item_service_kind(item)
    await attach_image_variants([item], store["_id"])
    public_headers(response)
    return ser(item)


@router.get("/customer/stores/{slug}/bootstrap")
async def customer_bootstrap(slug: str, user: dict = Depends(current_user)):
    if user["role"] != "customer":
        raise HTTPException(403, "Customer account required")
    store = await live_store(slug)
    scope = {"store_id": store["_id"], "customer_id": user["_id"]}
    prefs, loyalty, favorites, bookings, unread, codes = await asyncio.gather(
        db.customer_prefs.find_one(scope, {"consent": 1, "birthday": 1, "preferred_language": 1, "favorite_note": 1, "marketing": 1}),
        db.loyalty_accounts.find_one(scope, {"points": 1, "visits": 1, "tier": 1}),
        db.favorites.find(scope, {"kind": 1, "ref_id": 1, "label": 1}).sort("_id", -1).limit(8).to_list(8),
        db.bookings.find(scope, {"service": 1, "status": 1, "preferred_at": 1}).sort("preferred_at", -1).limit(5).to_list(5),
        db.notifications.count_documents({**scope, "read": False}),
        db.offer_redemptions.find(scope, {"title": 1, "code": 1, "status": 1, "expires_at": 1}).sort("created_at", -1).limit(20).to_list(20))
    return {"store_id": str(store["_id"]), "customer_id": str(user["_id"]),
        "profile": {key: user.get(key) for key in ("name", "email", "phone")},
        "preferences": ser(prefs), "loyalty": ser(loyalty), "favorites": ser(favorites), "bookings": ser(bookings), "unread": unread, "offer_codes": ser(codes)}
