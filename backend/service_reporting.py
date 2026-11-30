"""Date scopes and aggregation for the room and table service desks."""
import re
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo
from fastapi import HTTPException


def report_dates(store, period, start=None, end=None, clock=None):
    tz = ZoneInfo(store.get("timezone") or "Asia/Kolkata")
    today = (clock or datetime.now(timezone.utc)).astimezone(tz).date()
    if period == "all":
        return {}, None, None
    if period == "today":
        start = end = today
    elif period == "7d":
        start, end = today - timedelta(days=6), today
    elif period == "month":
        start, end = today.replace(day=1), today
    elif period == "custom":
        if not start or not end or start > end or (end - start).days > 365:
            raise HTTPException(422, "Choose a start and end date within 366 days")
    else:
        raise HTTPException(422, "Invalid reporting period")
    return {"created_at": {
        "$gte": datetime.combine(start, time.min, tzinfo=tz).astimezone(timezone.utc),
        "$lt": datetime.combine(end + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc),
    }}, start.isoformat(), end.isoformat()


def report_pipeline(scope, tz, page=1, search="", status="all", size=20, sort="newest", table="", customer="", group="all"):
    size = min(max(size, 1), 100)
    # Aggregate the entire date scope before paginating rows. Payments are the
    # current net receipts against requests created in the selected period.
    fields = {"count": {"$sum": 1}, "value": {"$sum": "$charge"},
              "original": {"$sum": "$quote"}, "paid": {"$sum": "$paid"},
              "due": {"$sum": "$due"}, "refund": {"$sum": "$refund"}}
    row_scope = {}
    if table.strip():
        row_scope["table"] = {"$regex": re.escape(table.strip()), "$options": "i"}
    if customer.strip():
        row_scope["name"] = {"$regex": re.escape(customer.strip()), "$options": "i"}
    if status != "all":
        row_scope["status"] = status
    if group != "all":
        terminal = ["delivered", "completed", "cancelled", "declined"]
        row_scope["$and"] = [{"status": {"$in" if group == "history" else "$nin": terminal}}]
    if search.strip():
        row_scope["$or"] = [{key: {"$regex": re.escape(search.strip()), "$options": "i"}}
                             for key in ("number", "table", "name", "phone", "items.name")]
    return [
        {"$match": scope},
        {"$addFields": {"charge": {"$cond": [{"$in": ["$status", ["cancelled", "declined"]]}, 0, "$total"]},
                        "quote": {"$ifNull": ["$original_total", "$total"]},
                        "paid": {"$ifNull": ["$paid_amount", 0]}}},
        {"$addFields": {"due": {"$max": [0, {"$subtract": ["$charge", "$paid"]}]},
                        "refund": {"$max": [0, {"$subtract": ["$paid", "$charge"]}]}}},
        {"$facet": {
            "stats": [{"$group": {"_id": "$status", **fields}}],
            "daily": [{"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": tz}}, **fields}}, {"$sort": {"_id": -1}}],
            "items": [{"$match": row_scope}, {"$sort": {"created_at": 1 if sort == "oldest" else -1, "_id": 1 if sort == "oldest" else -1}}, {"$skip": (page - 1) * size}, {"$limit": size},
                      {"$project": {"receipt_token": 0, "request_key": 0, "visit_hash": 0, "charge": 0, "quote": 0, "paid": 0, "due": 0, "refund": 0}}],
            "matched": [{"$match": row_scope}, {"$count": "count"}],
        }},
    ]
