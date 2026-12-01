"""Display tag choices from the store's imported library, retaining custom labels."""
from review_template_scope import library_store_scope
from review_topic_normalization import normalize_topic, normalized_topic_expression


async def library_topics(database, store, configured):
    rows = await database.review_templates.aggregate([
        {"$match": {"active": True, **library_store_scope(store)}},
        {"$unwind": "$tags"},
        {"$project": {"key": normalized_topic_expression("$tags"), "rating": 1}},
        {"$match": {"key": {"$ne": ""}}},
        {"$group": {"_id": "$key", "ratings": {"$addToSet": "$rating"}}},
        {"$sort": {"_id": 1}},
    ], allowDiskUse=True).to_list(None)
    # An empty library still allows the configured prompts for writing one's
    # own feedback; never invent review records or relabel imported reviews.
    if not rows:
        return configured
    available = {row["_id"]: sorted(row["ratings"]) for row in rows}
    result = []
    for topic in configured:
        key = normalize_topic(topic.get("key"))
        if key in available:
            ratings = available.pop(key)
            if topic.get("ratings"):
                ratings = [r for r in ratings if r in topic["ratings"]]
            if ratings:
                result.append({**topic, "key": key, "ratings": ratings})
    for key, ratings in available.items():
        result.append({"_id": "library-tag:" + key, "key": key, "labels": {}, "ratings": ratings, "active": True})
    return result
