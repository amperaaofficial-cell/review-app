"""Offer claim rewards are committed in the same transaction as the claim."""
from core import now


async def credit_claim(database, store, claim, session):
    points = claim.get("points_awarded", 0)
    if points <= 0:
        return
    key = "offer-claim:" + str(claim["_id"])
    result = await database.loyalty_transactions.update_one({"key": key}, {"$setOnInsert": {
        "store_id": store["_id"], "customer_id": claim["customer_id"], "kind": "offer_claim",
        "points": points, "key": key, "offer_id": claim["offer_id"], "claim_id": claim["_id"],
        "note": claim["title"], "created_at": now()}}, upsert=True, session=session)
    if result.upserted_id is None:
        return
    await database.loyalty_accounts.update_one(
        {"store_id": store["_id"], "customer_id": claim["customer_id"]},
        {"$inc": {"points": points, "lifetime_points": points}, "$set": {"updated_at": now()},
         "$setOnInsert": {"joined_at": now(), "visits": 0}}, upsert=True, session=session)
