from mongo_driver import aggregate_cursor
"""Read-only review analytics from store/template scope and successful copy events.

Inventory is a current snapshot; dates restrict copy events, never invent past
availability. A shared template is one eligible slot in each applicable store.
"""
import asyncio
import re
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta
from typing import Literal, Optional
from zoneinfo import ZoneInfo
from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query
from core import db, now, ser, require_roles

LANGUAGES = ("en", "hi", "gu", "unknown")
TZ = ZoneInfo("Asia/Kolkata")
router = APIRouter(prefix="/api/super/review-analytics", dependencies=[Depends(require_roles("super_admin"))])


def valid_id(value):
    try:
        return ObjectId(value)
    except Exception:
        raise HTTPException(422, "Invalid store or review template ID")


@dataclass
class Filters:
    store_id: Optional[ObjectId] = None
    language: str = ""
    industry: str = ""
    status: str = ""
    q: str = ""
    period: str = "all"
    since: Optional[datetime] = None
    until: Optional[datetime] = None
    previous_since: Optional[datetime] = None
    as_of: Optional[datetime] = None

    def store_match(self):
        out = {}
        for key, value in (("_id", self.store_id), ("industry", self.industry), ("status", self.status)):
            if value:
                out[key] = value
        if self.q:
            out["name"] = {"$regex": re.escape(self.q), "$options": "i"}
        return out

    def window(self, previous=False):
        if previous and self.since is None:
            return {"_id": {"$exists": False}}
        since = self.previous_since if previous else self.since
        until = self.since if previous else self.until
        bounds = {"$lt": until}
        if since:
            bounds["$gte"] = since
        return {"copied_at": bounds}

    def metadata(self):
        return ser({"period": self.period, "start": self.since, "end_exclusive": self.until,
                    "previous_start": self.previous_since, "previous_end_exclusive": self.since,
                    "timezone": "Asia/Kolkata", "as_of": self.as_of,
                    "inventory_basis": "Current active eligible store/template pairs; dates filter successful copies only"})


async def filters(store_id: Optional[str] = None, language: Literal["", "en", "hi", "gu", "unknown"] = "",
                  industry: str = Query("", max_length=60), status: str = Query("", max_length=40),
                  q: str = Query("", max_length=120), period: Literal["7", "30", "90", "all", "custom"] = "all",
                  start: Optional[str] = None, end: Optional[str] = None):
    ts = now()
    today = ts.astimezone(TZ).date()
    since, until = None, ts
    if start or end or period == "custom":
        try:
            if not start or not end:
                raise ValueError
            first, last = date.fromisoformat(start), date.fromisoformat(end)
        except ValueError:
            raise HTTPException(422, "Provide both dates in YYYY-MM-DD format")
        if first > last or last > today or (last-first).days > 365:
            raise HTTPException(422, "Choose an ordered date range of at most 366 days ending no later than today")
        since = datetime.combine(first, time.min, TZ)
        until = min(datetime.combine(last+timedelta(days=1), time.min, TZ), ts)
        period = "custom"
    elif period != "all":
        since = datetime.combine(today-timedelta(days=int(period)-1), time.min, TZ)
    sid = valid_id(store_id) if store_id else None
    if sid and not await db.stores.find_one({"_id": sid}, {"_id": 1}):
        raise HTTPException(404, "Store not found")
    return Filters(sid, language, industry, status, q, period, since, until,
                   since-(until-since) if since else None, ts)


def language_value(field):
    return {"$cond": [{"$in": [field, list(LANGUAGES[:3])]}, field, "unknown"]}


def event_enrichment(include_content=False):
    # A matching text hash alone cannot prove an old language: metadata may have
    # changed. Require a provably unchanged template at the time of the copy.
    reliable = {"$and": [
        {"$eq": [{"$type": "$t.created_at"}, "date"]},
        {"$eq": [{"$type": "$copied_at"}, "date"]},
        {"$ne": [{"$ifNull": ["$hash", None]}, None]},
        {"$eq": ["$hash", "$t.hash"]}, {"$lte": ["$t.created_at", "$copied_at"]},
        {"$lte": [{"$ifNull": ["$t.updated_at", "$t.created_at"]}, "$copied_at"]}]}
    fields = {"language": 1, "hash": 1, "created_at": 1, "updated_at": 1}
    if include_content:
        fields.update(text=1, tags=1, rating=1)
    return [
        {"$lookup": {"from": "review_templates", "let": {"tid": "$template_id"}, "pipeline": [
            {"$match": {"$expr": {"$eq": ["$_id", "$$tid"]}}}, {"$project": fields}], "as": "linked_template"}},
        {"$set": {"t": {"$arrayElemAt": ["$linked_template", 0]}}},
        {"$set": {"reliable_template": reliable}},
        {"$set": {"event_language": {"$cond": [
            {"$in": ["$language", list(LANGUAGES[:3])]}, "$language",
            {"$cond": [{"$and": [{"$eq": [{"$ifNull": ["$language", None]}, None]}, "$reliable_template"]},
                       language_value("$t.language"), "unknown"]}]},
            "language_attribution": {"$cond": [{"$in": ["$language", list(LANGUAGES[:3])]}, "copy_snapshot",
                {"$cond": [{"$and": [reliable, {"$eq": [{"$ifNull": ["$language", None]}, None]}]}, "unchanged_template", "unclassified"]}]}}}]


def metric_groups(identity):
    return [{"$group": {"_id": identity, "uses": {"$sum": 1}}},
            {"$group": {"_id": None, "total_uses": {"$sum": "$uses"},
                        "unique_used": {"$sum": {"$cond": [{"$eq": [{"$type": "$_id.template"}, "objectId"]}, 1, 0]}}}}]


def usage_facets(f):
    identity = {"store": "$store_id", "template": "$template_id"}
    return {"$facet": {
        "current": [{"$match": f.window()}, *metric_groups(identity)],
        "previous": [{"$match": f.window(True)}, *metric_groups(identity)],
        "languages": [{"$match": f.window()},
            {"$group": {"_id": {**identity, "language": "$event_language"}, "uses": {"$sum": 1}}},
            {"$group": {"_id": "$_id.language", "total_uses": {"$sum": "$uses"},
                "unique_used": {"$sum": {"$cond": [{"$eq": [{"$type": "$_id.template"}, "objectId"]}, 1, 0]}}}}],
        "quality": [{"$match": f.window()}, {"$group": {"_id": None,
            "unclassified_language_uses": {"$sum": {"$cond": [{"$eq": ["$event_language", "unknown"]}, 1, 0]}},
            "unassigned_store_uses": {"$sum": {"$cond": [{"$eq": [{"$ifNull": ["$s._id", None]}, None]}, 1, 0]}}}}]}}


def event_base(f, include_previous=False, join_store=True, include_content=False):
    bounds = {"$lt": f.until}
    first = f.previous_since if include_previous else f.since
    if first:
        bounds["$gte"] = first
    match = {"copied_at": bounds}
    if f.store_id:
        match["store_id"] = f.store_id
    pipe = [{"$match": match}]
    if join_store:
        pipe += [{"$lookup": {"from": "stores", "localField": "store_id", "foreignField": "_id", "as": "joined_store"}},
                 {"$set": {"s": {"$arrayElemAt": ["$joined_store", 0]}}}]
        sm = f.store_match()
        if sm:
            pipe.append({"$match": {"s."+key: value for key, value in sm.items()}})
    pipe += event_enrichment(include_content)
    if f.language:
        pipe.append({"$match": {"event_language": f.language}})
    if not include_content:
        pipe.append({"$project": {"_id": 0, "store_id": 1, "template_id": 1, "copied_at": 1, "event_language": 1, "s._id": 1}})
    return pipe


def eligibility_terms():
    return {"$and": [{"$eq": ["$active", True]}, {"$or": [
        {"$in": ["$$sid", {"$ifNull": ["$store_ids", []]}]},
        {"$and": [{"$eq": ["$is_global", True]},
                  {"$in": [{"$ifNull": ["$industry", ""]}, ["", "$$industry"]]}]}]},
        {"$in": ["$language", "$$enabled"]},
        {"$not": [{"$in": ["$$sid", {"$ifNull": ["$excluded_store_ids", []]}]}]}]}


def inventory_lookup(f):
    extra = [{"$match": {"$expr": {"$eq": [language_value("$language"), f.language]}}}] if f.language else []
    return {"$lookup": {"from": "review_templates", "let": {"sid": "$_id", "industry": "$industry",
        "enabled": {"$cond": [{"$gt": [{"$size": {"$ifNull": ["$enabled_languages", []]}}, 0]},
                               "$enabled_languages", [{"$ifNull": ["$default_language", "en"]}]]}},
        "pipeline": [{"$match": {"$expr": eligibility_terms()}}, *extra,
            {"$lookup": {"from": "review_cooldowns", "let": {"tid": "$_id"}, "pipeline": [
                {"$match": {"cooldown_status": "active", "cooldown_expires_at": {"$gt": f.as_of},
                    "$expr": {"$and": [{"$eq": ["$store_id", "$$sid"]}, {"$eq": ["$review_template_id", "$$tid"]}]}}},
                {"$limit": 1}, {"$project": {"_id": 1, "cooldown_expires_at": 1}}], "as": "cooldown"}},
            {"$group": {"_id": {"language": language_value("$language"), "rating": "$rating"},
                "total_templates": {"$sum": 1},
                "cooldown": {"$sum": {"$cond": [{"$gt": [{"$size": "$cooldown"}, 0]}, 1, 0]}}}},
            {"$group": {"_id": "$_id.language", "total_templates": {"$sum": "$total_templates"},
                "cooldown": {"$sum": "$cooldown"}, "ratings": {"$push": {
                    "rating": "$_id.rating", "total_templates": "$total_templates", "cooldown": "$cooldown"}}}}], "as": "inventory"}}


def percent(numerator, denominator):
    return {"$cond": [{"$gt": [denominator, 0]}, {"$round": [{"$multiply": [{"$divide": [numerator, denominator]}, 100]}, 2]}, 0]}


def metrics_projection():
    return [{"$set": {"available": {"$subtract": ["$total_templates", "$cooldown"]}}},
            {"$set": {"usage_percentage": percent("$unique_used", "$total_templates"),
                      "availability_percentage": percent("$available", "$total_templates"),
                      "cooldown_percentage": percent("$cooldown", "$total_templates")}}]


def store_pipeline(f):
    history = event_base(f, include_previous=True, join_store=False)
    history[0]["$match"]["$expr"] = {"$eq": ["$store_id", "$$sid"]}
    return [{"$match": f.store_match()}, inventory_lookup(f),
        {"$lookup": {"from": "review_usage_events", "let": {"sid": "$_id"},
                     "pipeline": [*history, usage_facets(f)], "as": "history"}},
        {"$set": {"history": {"$arrayElemAt": ["$history", 0]},
                  "total_templates": {"$sum": "$inventory.total_templates"}, "cooldown": {"$sum": "$inventory.cooldown"}}},
        {"$set": {"total_uses": {"$ifNull": [{"$arrayElemAt": ["$history.current.total_uses", 0]}, 0]},
                  "unique_used": {"$ifNull": [{"$arrayElemAt": ["$history.current.unique_used", 0]}, 0]},
                  "previous_uses": {"$ifNull": [{"$arrayElemAt": ["$history.previous.total_uses", 0]}, 0]}}},
        *metrics_projection(), {"$project": {"name": 1, "slug": 1, "status": 1, "industry": 1, "enabled_languages": 1,
            "total_templates": 1, "available": 1, "cooldown": 1, "total_uses": 1, "unique_used": 1,
            "previous_uses": 1, "usage_percentage": 1, "availability_percentage": 1, "cooldown_percentage": 1,
            "inventory": 1, "language_usage": "$history.languages"}}]


def decorate_metrics(row):
    row = {"total_templates": 0, "available": 0, "cooldown": 0, "total_uses": 0, "unique_used": 0, **row}
    for name, field in (("usage_percentage", "unique_used"), ("availability_percentage", "available"), ("cooldown_percentage", "cooldown")):
        row[name] = round(row[field] / row["total_templates"] * 100, 2) if row["total_templates"] else 0
    return row


def language_rows(inventory, usage):
    inv = {r["_id"]: r for r in inventory}
    uses = {r["_id"]: r for r in usage}
    return [{"language": lang, **decorate_metrics({
        "total_templates": inv.get(lang, {}).get("total_templates", 0), "cooldown": inv.get(lang, {}).get("cooldown", 0),
        "available": inv.get(lang, {}).get("total_templates", 0)-inv.get(lang, {}).get("cooldown", 0),
        "total_uses": uses.get(lang, {}).get("total_uses", 0), "unique_used": uses.get(lang, {}).get("unique_used", 0)})}
        for lang in LANGUAGES]


def rating_rows(inventory):
    rows = []
    for rating in range(5, 0, -1):
        matching = [r for lang in inventory for r in lang.get("ratings", []) if r.get("rating") == rating]
        total = sum(r["total_templates"] for r in matching)
        cooldown = sum(r["cooldown"] for r in matching)
        rows.append({"rating": rating, **decorate_metrics({"total_templates": total,
            "cooldown": cooldown, "available": total-cooldown})})
    return rows


def decorate_store(row):
    row["ratings"] = rating_rows(row.get("inventory", []))
    row["languages"] = language_rows(row.pop("inventory", []), row.pop("language_usage", []))
    return ser(row)


async def aggregate(collection, pipeline):
    return (await (await aggregate_cursor(collection, pipeline, allowDiskUse=True)).to_list(1))[0]


@router.get("/options")
async def options(q: str = Query("", max_length=120), page: int = Query(1, ge=1)):
    match = {"name": {"$regex": re.escape(q), "$options": "i"}} if q else {}
    stores, groups = await asyncio.gather(
        db.stores.find(match, {"name": 1, "industry": 1, "status": 1}).sort([("name", 1), ("_id", 1)]).skip((page-1)*50).limit(50).to_list(50),
        aggregate(db.stores, [{"$facet": {"industries": [{"$group": {"_id": "$industry"}}, {"$sort": {"_id": 1}}, {"$limit": 200}],
            "statuses": [{"$group": {"_id": "$status"}}, {"$sort": {"_id": 1}}, {"$limit": 50}]}}]))
    return {"stores": ser(stores), "store_total": await db.stores.count_documents(match),
            "industries": [r["_id"] for r in groups["industries"] if r["_id"]],
            "statuses": [r["_id"] for r in groups["statuses"] if r["_id"]]}


async def distinct_templates(f):
    # Existence check only: do not materialize every matching store per template.
    sm = f.store_match()
    terms = {"$or": [{"$in": ["$_id", "$$assigned"]},
        {"$and": [{"$eq": ["$$global", True]}, {"$in": ["$$industry", ["", "$industry"]]}]}]}
    enabled = {"$cond": [{"$gt": [{"$size": {"$ifNull": ["$enabled_languages", []]}}, 0]}, "$enabled_languages", [{"$ifNull": ["$default_language", "en"]}]]}
    match = {"active": True}
    if f.language:
        match["$expr"] = {"$eq": [language_value("$language"), f.language]}
    result = await (await aggregate_cursor(db.review_templates, [{"$match": match},
        {"$lookup": {"from": "stores", "let": {"assigned": {"$ifNull": ["$store_ids", []]},
            "global": "$is_global", "industry": {"$ifNull": ["$industry", ""]}, "lang": "$language",
            "excluded": {"$ifNull": ["$excluded_store_ids", []]}}, "pipeline": [
                {"$match": {**sm, "$expr": {"$and": [terms, {"$in": ["$$lang", enabled]},
                    {"$not": [{"$in": ["$_id", "$$excluded"]}]}]}}}, {"$limit": 1}, {"$project": {"_id": 1}}], "as": "eligible_store"}},
        {"$match": {"eligible_store.0": {"$exists": True}}}, {"$count": "count"}], allowDiskUse=True)).to_list(1)
    return result[0]["count"] if result else 0


@router.get("/overview")
async def overview(f: Filters = Depends(filters)):
    inventory, history, distinct = await asyncio.gather(
        aggregate(db.stores, [*store_pipeline(f), {"$facet": {
            "summary": [{"$group": {"_id": None, "total_stores": {"$sum": 1},
                "total_templates": {"$sum": "$total_templates"}, "cooldown": {"$sum": "$cooldown"}, "available": {"$sum": "$available"}}}],
            "languages": [{"$unwind": "$inventory"}, {"$group": {"_id": "$inventory._id",
                "total_templates": {"$sum": "$inventory.total_templates"}, "cooldown": {"$sum": "$inventory.cooldown"},
                "rating_groups": {"$push": "$inventory.ratings"}}}],
            "comparisons": [{"$sort": {"total_uses": -1, "_id": 1}}, {"$limit": 12}]}}]),
        aggregate(db.review_usage_events, [*event_base(f, True), usage_facets(f)]), distinct_templates(f))
    summary = inventory["summary"][0] if inventory["summary"] else {"total_stores": 0}
    current = history["current"][0] if history["current"] else {}
    previous = history["previous"][0] if history["previous"] else {"total_uses": 0, "unique_used": 0}
    summary = decorate_metrics({**summary, **current, "distinct_templates": distinct})
    prior = previous.get("total_uses", 0)
    comparison = None if f.since is None else {"total_uses": prior, "unique_used": previous.get("unique_used", 0),
        "change_percentage": round((summary["total_uses"]-prior)/prior*100, 2) if prior else None,
        "change_absolute": summary["total_uses"]-prior}
    rating_inventory = [{"ratings": [r for group in lang.get("rating_groups", []) for r in group]}
                        for lang in inventory["languages"]]
    return {"summary": ser(summary), "ratings": rating_rows(rating_inventory),
            "languages": language_rows(inventory["languages"], history["languages"]),
            "comparisons": [decorate_store(row) for row in inventory["comparisons"]],
            "comparison": comparison, "quality": ser(history["quality"][0] if history["quality"] else {
                "unassigned_store_uses": 0, "unclassified_language_uses": 0}), "range": f.metadata()}


@router.get("/inventory")
async def review_inventory(f: Filters = Depends(filters), page: int = Query(1, ge=1),
                           size: int = Query(25, ge=1, le=100),
                           rating: Optional[int] = Query(None, ge=1, le=5),
                           availability: Literal["", "available", "cooldown"] = "",
                           text: str = Query("", max_length=120)):
    lookup = inventory_lookup(f)
    # Reuse exactly the same eligibility and cooldown joins as the summary.
    pipeline = lookup["$lookup"]["pipeline"]
    lookup["$lookup"]["pipeline"] = pipeline[:-2]
    lookup["$lookup"]["pipeline"] += [{"$set": {"in_cooldown": {"$gt": [{"$size": "$cooldown"}, 0]}}}]
    match = {}
    if rating is not None:
        match["inventory.rating"] = rating
    if availability:
        match["inventory.in_cooldown"] = availability == "cooldown"
    if text:
        match["inventory.text"] = {"$regex": re.escape(text), "$options": "i"}
    result = await aggregate(db.stores, [{"$match": f.store_match()}, lookup,
        {"$unwind": "$inventory"}, {"$match": match},
        {"$sort": {"name": 1, "_id": 1, "inventory.rating": -1, "inventory._id": 1}},
        {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": (page-1)*size}, {"$limit": size},
            {"$project": {"_id": 0, "store_id": "$_id", "store_name": "$name", "template_id": "$inventory._id",
                "text": "$inventory.text", "rating": "$inventory.rating", "language": "$inventory.language",
                "tags": "$inventory.tags", "in_cooldown": "$inventory.in_cooldown",
                "cooldown_expires_at": {"$arrayElemAt": ["$inventory.cooldown.cooldown_expires_at", 0]}}}]}}])
    return {"items": ser(result["items"]), "total": result["total"][0]["n"] if result["total"] else 0,
            "page": page, "size": size, "range": f.metadata()}


@router.get("/stores")
async def stores(f: Filters = Depends(filters), page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100),
                 sort: Literal["name", "total_templates", "available", "cooldown", "unique_used", "total_uses", "usage_percentage", "availability_percentage", "cooldown_percentage"] = "total_uses",
                 direction: Literal["asc", "desc"] = "desc"):
    result = await aggregate(db.stores, [*store_pipeline(f), {"$sort": {sort: 1 if direction == "asc" else -1, "_id": 1}},
        {"$facet": {"total": [{"$count": "n"}], "items": [{"$skip": (page-1)*size}, {"$limit": size}]}}])
    return {"items": [decorate_store(row) for row in result["items"]], "total": result["total"][0]["n"] if result["total"] else 0,
            "page": page, "size": size, "range": f.metadata()}


@router.get("/stores/{store_id}")
async def store_details(store_id: str, f: Filters = Depends(filters)):
    sid = valid_id(store_id)
    result = await (await aggregate_cursor(db.stores, store_pipeline(replace(f, store_id=sid)), allowDiskUse=True)).to_list(1)
    if not result:
        raise HTTPException(404, "Store not found in the selected scope")
    return {"store": decorate_store(result[0]), "range": f.metadata()}


@router.get("/languages")
async def languages(f: Filters = Depends(filters)):
    data = await overview(f)
    return {"items": data["languages"], "quality": data["quality"], "range": data["range"]}


@router.get("/stores/{store_id}/languages")
async def store_languages(store_id: str, f: Filters = Depends(filters)):
    data = await store_details(store_id, f)
    return {"items": data["store"]["languages"], "range": data["range"]}


@router.get("/trends")
async def trends(f: Filters = Depends(filters)):
    grain = "day" if f.since else "month"
    fmt = "%Y-%m-%d" if grain == "day" else "%Y-%m"
    rows = await (await aggregate_cursor(db.review_usage_events, [*event_base(f),
        {"$group": {"_id": {"date": {"$dateToString": {"format": fmt, "date": "$copied_at", "timezone": "Asia/Kolkata"}},
                              "language": "$event_language"}, "count": {"$sum": 1}}},
        {"$group": {"_id": "$_id.date", "counts": {"$push": {"k": "$_id.language", "v": "$count"}}, "total": {"$sum": "$count"}}},
        {"$project": {"date": "$_id", "counts": {"$arrayToObject": "$counts"}, "total": 1, "_id": 0}},
        {"$sort": {"date": 1}}, {"$limit": 1201}], allowDiskUse=True)).to_list(1201)
    if len(rows) > 1200:
        raise HTTPException(422, "Trend spans over 100 years; select a date range")
    series = {row["date"]: {"date": row["date"], **{lang: row["counts"].get(lang, 0) for lang in LANGUAGES}, "total": row["total"]} for row in rows}
    if f.since:
        cursor, end = f.since.astimezone(TZ).date(), f.until.astimezone(TZ).date()
        if f.until.astimezone(TZ).time() == time.min:
            end -= timedelta(days=1)
        while cursor <= end:
            key = cursor.isoformat()
            series.setdefault(key, {"date": key, "total": 0, **dict.fromkeys(LANGUAGES, 0)})
            cursor += timedelta(days=1)
    elif rows:
        year, month = map(int, rows[0]["date"].split("-"))
        last = f.until.astimezone(TZ)
        if (last.year-year)*12+last.month-month >= 1200:
            raise HTTPException(422, "Trend spans over 100 years; select a date range")
        while (year, month) <= (last.year, last.month):
            key = f"{year:04d}-{month:02d}"
            series.setdefault(key, {"date": key, "total": 0, **dict.fromkeys(LANGUAGES, 0)})
            year, month = (year+1, 1) if month == 12 else (year, month+1)
    return {"items": [series[key] for key in sorted(series)], "grain": grain, "range": f.metadata()}


@router.get("/usage-history")
async def usage_history(f: Filters = Depends(filters), rating: Optional[int] = Query(None, ge=1, le=5),
                        template_id: Optional[str] = None, usage_status: Literal["", "successful", "active", "expired", "cleared", "available"] = "",
                        page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100)):
    pipe = event_base(f, include_content=True)
    extra = {}
    if rating:
        extra["rating"] = rating
    if template_id:
        extra["template_id"] = valid_id(template_id)
    if extra:
        pipe.insert(1, {"$match": extra})
    pipe += [{"$lookup": {"from": "review_cooldowns", "let": {"sid": "$store_id", "tid": "$template_id"}, "pipeline": [
        {"$match": {"$expr": {"$and": [{"$eq": ["$store_id", "$$sid"]}, {"$eq": ["$review_template_id", "$$tid"]}]}}},
        {"$limit": 1}], "as": "current_cooldown"}},
        {"$set": {"c": {"$arrayElemAt": ["$current_cooldown", 0]}}},
        {"$set": {"current_cooldown_status": {"$switch": {"branches": [
            {"case": {"$eq": ["$c.cooldown_status", "cleared"]}, "then": "cleared"},
            {"case": {"$and": [{"$eq": ["$c.cooldown_status", "active"]}, {"$gt": ["$c.cooldown_expires_at", f.as_of]}]}, "then": "active"},
            {"case": {"$eq": ["$c.cooldown_status", "active"]}, "then": "expired"}], "default": "available"}}}}]
    if usage_status and usage_status != "successful":
        pipe.append({"$match": {"current_cooldown_status": usage_status}})
    pipe += [{"$sort": {"copied_at": -1, "_id": -1}}, {"$facet": {"total": [{"$count": "n"}], "items": [
        {"$skip": (page-1)*size}, {"$limit": size}, {"$project": {"store_id": 1, "store_name": {"$ifNull": ["$s.name", "Deleted or unassigned store"]},
            "template_id": 1, "rating": 1, "language": "$event_language", "language_attribution": 1,
            "text": {"$ifNull": ["$text", {"$cond": ["$reliable_template", "$t.text", None]}]},
            "tags": {"$ifNull": ["$tags", {"$cond": ["$reliable_template", "$t.tags", []]}]},
            "copied_at": 1, "next_eligible_at": 1, "usage_status": {"$literal": "successful"}, "current_cooldown_status": 1}}]}}]
    result = await aggregate(db.review_usage_events, pipe)
    return {"items": ser(result["items"]), "total": result["total"][0]["n"] if result["total"] else 0,
            "page": page, "size": size, "range": f.metadata()}
