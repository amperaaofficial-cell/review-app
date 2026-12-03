"""Configured topic scope and matching against imported template tags."""
from review_topic_normalization import normalize_topic


def topic_scope(store):
    return {"active": True, "$or": [
        {"store_ids": store["_id"]},
        {"store_ids": {"$size": 0}, "industry": {"$in": [None, "", store.get("industry")]}}
    ]}


async def matching_topic_keys(database, store, selected):
    keys = {normalize_topic(value) for value in selected} - {""}
    if not keys:
        return []
    configured = await database.review_topics.find(topic_scope(store), {"key": 1, "labels.en": 1}).to_list(100)
    # A custom key such as 'care' may be labelled 'Care experience'. Both refer
    # to the same configured topic; CSV tags are compared without rewriting them.
    matching = set(keys)
    for topic in configured:
        aliases = {normalize_topic(topic.get("key")), normalize_topic((topic.get("labels") or {}).get("en"))} - {""}
        if keys & aliases:
            matching.update(aliases)
    return sorted(matching)
