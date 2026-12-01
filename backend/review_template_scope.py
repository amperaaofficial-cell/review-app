"""Shared store scope, including persistent removals of inherited global templates."""


def enabled_languages(store):
    return store.get("enabled_languages") or [store.get("default_language") or "en"]


def template_scope(store):
    sid = store["_id"]
    scope = {"$or": [
        {"store_ids": sid} if sid is not None else {"_id": {"$exists": False}},
        {"is_global": True, "industry": {"$in": [None, "", store.get("industry")]}}]}
    if sid is not None:
        scope["excluded_store_ids"] = {"$ne": sid}
    return scope


def library_store_scope(store):
    return {**template_scope(store), "language": {"$in": enabled_languages(store)}}


def recipient_lookup(as_of, *, include_disabled_languages=False):
    """Reverse template scope; count stores and those with a usable cooldown state."""
    enabled = {"$cond": [{"$gt": [{"$size": {"$ifNull": ["$enabled_languages", []]}}, 0]},
                           "$enabled_languages", [{"$ifNull": ["$default_language", "en"]}]]}
    language_match = [] if include_disabled_languages else [{"$in": ["$$language", enabled]}]
    return {"$lookup": {"from": "stores", "let": {"tid": "$_id", "assigned": {"$ifNull": ["$store_ids", []]},
        "excluded": {"$ifNull": ["$excluded_store_ids", []]}, "global": {"$ifNull": ["$is_global", False]},
        "industry": {"$ifNull": ["$industry", ""]}, "language": "$language"}, "pipeline": [
            {"$match": {"$expr": {"$and": [
                {"$not": [{"$in": ["$_id", "$$excluded"]}]}, *language_match,
                {"$or": [{"$in": ["$_id", "$$assigned"]}, {"$and": [
                    {"$eq": ["$$global", True]}, {"$in": ["$$industry", ["", "$industry"]]}]}]}]}}},
            {"$lookup": {"from": "review_cooldowns", "let": {"sid": "$_id"}, "pipeline": [
                {"$match": {"cooldown_status": "active", "$expr": {"$and": [
                    {"$eq": ["$store_id", "$$sid"]}, {"$eq": ["$review_template_id", "$$tid"]},
                    {"$gt": ["$cooldown_expires_at", as_of]}]}}}, {"$limit": 1}, {"$project": {"_id": 1}}], "as": "blocked"}},
            {"$group": {"_id": None, "stores": {"$sum": 1}, "available_stores": {"$sum": {
                "$cond": [{"$eq": [{"$size": "$blocked"}, 0]}, 1, 0]}}}}], "as": "recipients"}}
