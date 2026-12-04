from store_codes import insert_store_with_code
from reset_protection import managed_bootstrap
import os
import logging
from datetime import timedelta
from core import db, now, hash_password, text_hash, DEFAULT_OWNER_PERMS, FEATURES, V3_FEATURES

I18N_TEMPLATES = {
    "hi": {
        5: ["बहुत बढ़िया अनुभव रहा। स्टाफ बहुत विनम्र था और सब कुछ साफ-सुथरा था।", "शानदार सेवा और अच्छी क्वालिटी। मैं ज़रूर दोबारा आऊँगा।",
            "टीम ने बहुत अच्छे से मदद की, माहौल भी बहुत अच्छा लगा।", "हर चीज़ समय पर और बेहतरीन तरीके से हुई। पूरी टीम को धन्यवाद!"],
        4: ["कुल मिलाकर अच्छा अनुभव रहा, बस थोड़ा इंतज़ार करना पड़ा।", "सेवा अच्छी थी और जगह साफ थी। थोड़ा और तेज़ हो सकता है।",
            "अच्छी क्वालिटी और सही दाम। मैं फिर से आना चाहूँगा।", "स्टाफ मददगार था, अनुभव काफ़ी अच्छा रहा।"],
        3: ["अनुभव ठीक-ठाक रहा। कुछ चीज़ें अच्छी थीं, कुछ में सुधार की ज़रूरत है।", "सेवा औसत थी, इंतज़ार थोड़ा लंबा था।",
            "क्वालिटी ठीक थी लेकिन कुछ खास नहीं लगा।", "स्टाफ विनम्र था, पर सेवा और बेहतर हो सकती है।"],
        2: ["इस बार अनुभव उम्मीद के मुताबिक नहीं रहा। सेवा धीमी थी।", "क्वालिटी पहले से कम लगी, थोड़ी निराशा हुई।",
            "काफ़ी देर इंतज़ार करना पड़ा और कोई जानकारी नहीं दी गई।", "साफ-सफाई और ध्यान देने में सुधार की ज़रूरत है।"],
        1: ["बहुत खराब अनुभव रहा। मेरी समस्या का कोई समाधान नहीं हुआ।", "स्टाफ का व्यवहार ठीक नहीं था और सेवा बहुत धीमी थी।",
            "इस बार की विज़िट से बहुत निराशा हुई।", "सेवा स्वीकार्य नहीं थी, उम्मीद है प्रबंधन ध्यान देगा।"],
    },
    "gu": {
        5: ["ખૂબ જ સરસ અનુભવ રહ્યો. સ્ટાફ ખૂબ નમ્ર હતો અને બધું સ્વચ્છ હતું.", "ઉત્તમ સેવા અને સારી ગુણવત્તા. હું ચોક્કસ ફરી આવીશ.",
            "ટીમે ખૂબ સરસ રીતે મદદ કરી, વાતાવરણ પણ સુંદર હતું.", "બધું સમયસર અને શ્રેષ્ઠ રીતે થયું. આખી ટીમનો આભાર!"],
        4: ["એકંદરે સારો અનુભવ રહ્યો, ફક્ત થોડી રાહ જોવી પડી.", "સેવા સારી હતી અને જગ્યા સ્વચ્છ હતી. થોડી ઝડપ વધે તો ઉત્તમ.",
            "સારી ગુણવત્તા અને યોગ્ય કિંમત. ફરી આવવાનું ગમશે.", "સ્ટાફ મદદરૂપ હતો, અનુભવ ઘણો સારો રહ્યો."],
        3: ["અનુભવ ઠીકઠાક રહ્યો. કેટલીક બાબતો સારી હતી, કેટલીકમાં સુધારાની જરૂર છે.", "સેવા સરેરાશ હતી, રાહ થોડી લાંબી હતી.",
            "ગુણવત્તા ઠીક હતી પણ ખાસ યાદગાર નહોતી.", "સ્ટાફ નમ્ર હતો, પણ સેવા વધુ સારી થઈ શકે."],
        2: ["આ વખતે અનુભવ અપેક્ષા મુજબ ન રહ્યો. સેવા ધીમી હતી.", "ગુણવત્તા પહેલા કરતાં ઓછી લાગી, થોડી નિરાશા થઈ.",
            "ઘણી રાહ જોવી પડી અને કોઈ માહિતી આપવામાં ન આવી.", "સ્વચ્છતા અને ધ્યાન આપવામાં સુધારાની જરૂર છે."],
        1: ["ખૂબ ખરાબ અનુભવ રહ્યો. મારી સમસ્યાનો કોઈ ઉકેલ ન આવ્યો.", "સ્ટાફનું વર્તન યોગ્ય ન હતું અને સેવા ખૂબ ધીમી હતી.",
            "આ મુલાકાતથી ખૂબ નિરાશા થઈ.", "સેવા સ્વીકાર્ય ન હતી, આશા છે મેનેજમેન્ટ ધ્યાન આપશે."],
    },
}


async def migrate_v3():
    # Additive, idempotent backfill: only sets fields that are missing.
    for s in await db.stores.find({"enabled_languages": {"$exists": False}}, {"default_language": 1}).to_list(10000):
        await db.stores.update_one({"_id": s["_id"]}, {"$set": {"enabled_languages": [s.get("default_language") or "en"]}})
    await db.stores.update_many({"show_amperaa_branding": {"$exists": False}}, {"$set": {"show_amperaa_branding": True}})
    await db.stores.update_many({"timezone": {"$exists": False}}, {"$set": {"timezone": "Asia/Kolkata"}})
    demo = await db.stores.find_one({"slug": "amperaa-demo"}, {"_id": 1})
    sa = await db.users.find_one({"role": "super_admin"}, {"_id": 1})
    for lang, by_rating in I18N_TEMPLATES.items():
        for rating, texts in by_rating.items():
            for t in texts:
                await db.review_templates.update_one({"hash": text_hash(t)}, {"$setOnInsert": {
                    "text": t, "rating": rating, "language": lang, "industry": "", "tags": ["general"], "source": "global",
                    "is_global": True, "store_ids": [demo["_id"]] if demo else [], "active": True,
                    "created_by": sa["_id"] if sa else None, "created_at": now()}}, upsert=True)
    if demo and not await db.migrations.find_one({"_id": "v3_demo_languages"}):
        await db.stores.update_one({"_id": demo["_id"]}, {"$addToSet": {"enabled_languages": {"$each": ["en", "hi", "gu"]}}})
    await db.migrations.update_one({"_id": "v3_demo_languages"}, {"$setOnInsert": {"applied_at": now()}}, upsert=True)
    await db.migrations.update_one({"_id": "v3_backfill"}, {"$setOnInsert": {"applied_at": now()}}, upsert=True)
    await migrate_v3b(demo)


PLANS = [("starter", "Starter", 499, 4990, ["reviews", "qr_codes", "social_links", "analytics", "feedback"], {"ai_monthly": 0, "catalogs": 1, "campaign_messages": 0}),
         ("growth", "Growth", 1299, 12990, ["reviews", "qr_codes", "social_links", "analytics", "feedback", "menu_catalog", "stamp_cards", "rewards", "customer_auth", "offers", "favorites", "ai_assist"], {"ai_monthly": 300, "catalogs": 3, "campaign_messages": 1000}),
         ("professional", "Professional", 2499, 24990, [f for f in FEATURES if f not in ("google_business",)], {"ai_monthly": 1500, "catalogs": 10, "campaign_messages": 5000}),
         ("enterprise", "Enterprise", 4999, 49990, list(FEATURES), {"ai_monthly": 10000, "catalogs": 50, "campaign_messages": 50000}),
         ("custom", "Custom", 0, 0, [], {})]

TOPICS = {"cafe": [("food_quality", "Food Quality", "खाने की गुणवत्ता", "ખોરાકની ગુણવત્તા"), ("taste", "Taste", "स्वाद", "સ્વાદ"), ("staff", "Staff", "स्टाफ", "સ્ટાફ"),
                   ("hygiene", "Hygiene", "साफ-सफाई", "સ્વચ્છતા"), ("ambience", "Ambience", "माहौल", "વાતાવરણ"), ("service", "Service", "सेवा", "સેવા"), ("pricing", "Pricing", "कीमत", "કિંમત")],
          "salon": [("haircut", "Haircut", "हेयरकट", "હેરકટ"), ("staff", "Staff", "स्टाफ", "સ્ટાફ"), ("styling", "Styling", "स्टाइलिंग", "સ્ટાઇલિંગ"),
                    ("cleanliness", "Cleanliness", "सफाई", "સફાઈ"), ("waiting_time", "Waiting Time", "इंतज़ार का समय", "રાહ જોવાનો સમય")],
          "medical-clinic": [("staff", "Staff", "स्टाफ", "સ્ટાફ"), ("communication", "Communication", "बातचीत", "વાતચીત"),
                             ("waiting_time", "Waiting Time", "इंतज़ार का समय", "રાહ જોવાનો સમય"), ("facilities", "Facilities", "सुविधाएँ", "સુવિધાઓ")],
          "retail-store": [("product_quality", "Product Quality", "प्रोडक्ट क्वालिटी", "પ્રોડક્ટ ગુણવત્તા"), ("price", "Price", "कीमत", "કિંમત"),
                           ("collection", "Collection", "कलेक्शन", "કલેક્શન"), ("service", "Service", "सेवा", "સેવા"), ("billing", "Billing", "बिलिंग", "બિલિંગ")]}


async def migrate_v3b(demo):
    # Additive and idempotent: only fills missing fields, never overwrites existing values.
    for s in await db.stores.find({}, {"features": 1}).to_list(10000):
        missing = {f"features.{f}": False for f in V3_FEATURES if f not in (s.get("features") or {})}
        if missing:
            await db.stores.update_one({"_id": s["_id"]}, {"$set": missing})
    await db.stores.update_many({"subscription": {"$exists": False}}, {"$set": {"subscription": {"plan_key": "legacy", "plan_name": "Legacy", "status": "legacy"}}})
    await db.stores.update_many({"action_permissions": {"$exists": False}}, {"$set": {"action_permissions": {}}})
    await db.store_memberships.update_many({"role": {"$exists": False}}, {"$set": {"role": "owner"}})
    for key, name, m, a, feats, limits in PLANS:
        await db.plans.update_one({"key": key}, {"$setOnInsert": {"name": name, "monthly_price": m, "annual_price": a, "currency": "INR", "trial_days": 14,
                                                               "features": {f: f in feats for f in FEATURES}, "limits": limits, "active": True, "created_at": now()}}, upsert=True)
    for ind, items in TOPICS.items():
        for key, en, hi, gu in items:
            await db.review_topics.update_one({"key": key, "industry": ind}, {"$setOnInsert": {
                "labels": {"en": en, "hi": hi, "gu": gu}, "prompts": {"en": f"What stood out about the {en.lower()}?"}, "ai_context": "",
                "ratings": [1, 2, 3, 4, 5], "store_ids": [], "active": True, "created_at": now()}}, upsert=True)
    for s in await db.stores.find({}, {"catalog_label": 1}).to_list(10000):
        if await db.menu_items.count_documents({"store_id": s["_id"], "catalog_id": {"$exists": False}}, limit=1):
            c = await db.catalogs.find_one({"store_id": s["_id"], "legacy": True})
            if not c:
                c = {"store_id": s["_id"], "name": s.get("catalog_label") or "Menu", "type": "menu", "slug": "main", "description": "",
                     "translations": {}, "active": True, "sort": 0, "legacy": True, "created_at": now()}
                c["_id"] = (await db.catalogs.insert_one(c)).inserted_id
            await db.menu_items.update_many({"store_id": s["_id"], "catalog_id": {"$exists": False}}, {"$set": {"catalog_id": c["_id"]}})
            await db.menu_categories.update_many({"store_id": s["_id"], "catalog_id": {"$exists": False}}, {"$set": {"catalog_id": c["_id"]}})
    if demo and not await db.migrations.find_one({"_id": "v3b_demo_modules"}):
        await db.stores.update_one({"_id": demo["_id"]}, {"$set": {**{f"features.{f}": True for f in V3_FEATURES if f != "google_business"},
                                                                  "ai": {"mode": "hybrid", "daily_limit": 100, "monthly_limit": 1500, "monthly_budget_usd": 5,
                                                                         "max_regenerations": 3, "max_tokens": 350}}})
        await db.migrations.insert_one({"_id": "v3b_demo_modules", "applied_at": now()})
    await db.migrations.update_one({"_id": "v3b_backfill"}, {"$setOnInsert": {"applied_at": now()}}, upsert=True)

log = logging.getLogger("seed")

CATEGORIES = [("Cafe", "Menu"), ("Restaurant", "Menu"), ("Hotel", "Menu"), ("Salon", "Services"), ("Spa", "Services"),
              ("Medical Clinic", "Services"), ("Hardware Shop", "Catalog"), ("Retail Store", "Catalog"), ("Gym", "Plans"),
              ("Showroom", "Catalog"), ("Electronics Shop", "Catalog"), ("Service Center", "Services")]

TEMPLATES = {
    5: ["Absolutely loved my visit. The staff were warm and attentive, and everything felt thoughtfully done.",
        "One of the best experiences I have had in a long time. Friendly team, great quality and a lovely atmosphere.",
        "Everything was spot on today. Quick service, genuine smiles and attention to small details.",
        "Highly recommend this place. The team clearly cares about their customers and it shows.",
        "Fantastic experience from start to finish. Clean, welcoming and the quality was excellent.",
        "I keep coming back because the service is consistently great. Thank you to the whole team!",
        "Wonderful place with a really pleasant vibe. Staff went out of their way to help me.",
        "Top notch quality and very professional service. I will definitely be visiting again soon."],
    4: ["Really good experience overall. Friendly staff and good quality, just a short wait at peak time.",
        "Very pleasant visit. Service was helpful and the place was clean and comfortable.",
        "Good quality and fair value. A couple of small things could improve but I would return.",
        "Nice atmosphere and attentive staff. It was a solid experience and I enjoyed my time here.",
        "Happy with my visit. The team was polite and things were handled well.",
        "Good service and a welcoming space. Would be perfect with slightly faster service.",
        "Enjoyed my time here. Staff were knowledgeable and the experience was smooth.",
        "A reliable place with good service. I would recommend it to friends."],
    3: ["It was an okay experience. Some things were good, a few could be better.",
        "Average visit overall. Staff were polite but service felt a little slow today.",
        "Decent place with room to improve. Quality was fine but not memorable this time.",
        "Mixed experience. The location is convenient but consistency could be better.",
        "Service was fair. I think with a bit more attention to detail it would be great.",
        "Not bad, not great. The basics were covered but the wait was longer than expected.",
        "An acceptable experience. Pricing felt slightly high for what was offered.",
        "Fine for a quick visit. A friendlier welcome would make a big difference."],
    2: ["Unfortunately my visit did not meet expectations. Service was slow and a bit disorganised.",
        "I was disappointed this time. The quality was below what I have seen before.",
        "The experience needs improvement. Staff seemed busy and communication was unclear.",
        "Not a great visit. I had to wait quite a while and nobody updated me.",
        "Below average experience. Cleanliness and attention to detail could be much better.",
        "I hoped for more. The service felt rushed and my concerns were not addressed.",
        "Several things went wrong during my visit. I hope the team looks into it.",
        "The value for money was not there today. Some improvements are needed."],
    1: ["Very poor experience. The service was unprofessional and my issue was not resolved.",
        "I was really unhappy with my visit. Long wait, no apology and low quality.",
        "Disappointing from start to finish. I would not recommend it based on this visit.",
        "The staff were unhelpful and the place was not well maintained during my visit.",
        "Bad experience overall. My order was wrong and nobody took responsibility.",
        "I expected much better. The service was careless and communication was rude.",
        "Not acceptable service today. I left without my problem being fixed.",
        "Terrible visit. I hope management reviews how customers are being treated."],
}


async def ensure_indexes():
    # Validated on the exact public active-item filter and (sort, _id) ordering:
    # synthetic 240-item store examined 8 documents rather than 240, without SORT.
    await db.menu_items.create_index([("store_id", 1), ("active", 1), ("sort", 1), ("_id", 1)], name="public_store_items")
    # Security lifecycle indexes, independent of speculative performance indexes.
    await db.refresh_tokens.create_index("expires_at", expireAfterSeconds=0)
    await db.auth_sessions.create_index("expires_at", expireAfterSeconds=0)
    await db.auth_sessions.create_index([("user_id", 1), ("created_at", -1)])
    # Support stable, bounded console table queries, including ties in dates/sort.
    table_indexes = {
        "menu_items": [[("store_id", 1), ("category_id", 1), ("sort", 1), ("_id", -1)]],
        "catalogs": [[("store_id", 1), ("sort", 1), ("_id", -1)]],
        "offers": [[("store_id", 1), ("created_at", -1), ("_id", -1)]],
        "qr_links": [[("store_id", 1), ("created_at", -1), ("_id", -1)]],
        "bookings": [[("store_id", 1), ("preferred_at", -1), ("_id", -1)]],
        "campaigns": [[("store_id", 1), ("created_at", -1), ("_id", -1)]],
        "invoices": [[("store_id", 1), ("created_at", -1), ("_id", -1)]],
        "loyalty_accounts": [[("store_id", 1), ("updated_at", -1), ("_id", -1)]],
        "store_memberships": [[("store_id", 1), ("_id", -1)]],
        "store_customers": [[("store_id", 1), ("updated_at", -1), ("_id", -1)]],
        "stamp_requests": [[("store_id", 1), ("status", 1), ("requested_at", -1), ("_id", -1)]],
        "stamp_cards": [[("store_id", 1), ("updated_at", -1), ("_id", -1)]],
        "stamp_transactions": [[("created_at", -1), ("_id", -1)]],
        "review_usage_events": [[("store_id", 1), ("copied_at", -1), ("_id", -1)]],
        "audit_logs": [[("created_at", -1), ("_id", -1)]],
        "analytics_events": [[("store_id", 1), ("type", 1), ("meta.code", 1)]],
    }
    for collection, indexes in table_indexes.items():
        for keys in indexes:
            await db[collection].create_index(keys)
    await db.service_requests.create_index([("store_id", 1), ("kind", 1), ("updated_at", -1)])
    await db.store_customers.create_index([("store_id", 1), ("identity_key", 1)], unique=True)
    await db.store_customers.create_index([("store_id", 1), ("updated_at", -1)])
    await db.store_customers.create_index([("store_id", 1), ("normalized_phone", 1)])
    await db.store_customers.create_index([("store_id", 1), ("normalized_email", 1)])
    await db.service_requests.create_index([("store_id", 1), ("visit_hash", 1), ("created_at", -1)])
    await db.service_requests.create_index([("store_id", 1), ("customer_id", 1), ("created_at", -1)])
    await db.service_requests.create_index([("store_id", 1), ("store_customer_id", 1), ("created_at", -1)])
    await db.service_requests.create_index([("store_id", 1), ("receipt_token", 1)])
    await db.service_requests.create_index([("store_id", 1), ("created_at", -1)])
    await db.service_requests.create_index([("store_id", 1), ("request_key", 1)], unique=True)
    await db.service_requests.create_index([("store_id", 1), ("number", 1)], unique=True)
    await db.users.create_index("email", unique=True)
    await db.users.create_index("role")
    await db.login_attempts.create_index("expires_at", expireAfterSeconds=0)
    await db.rate_limits.create_index("expires_at", expireAfterSeconds=0)
    await db.stores.create_index("slug", unique=True)
    await db.stores.create_index("store_code", unique=True, name="unique_store_code", partialFilterExpression={"store_code": {"$type": "number"}})
    await db.stores.create_index([("status", 1), ("created_at", -1)])
    await db.store_memberships.create_index([("user_id", 1), ("store_id", 1)], unique=True)
    await db.store_memberships.create_index("store_id")
    await db.store_domains.create_index("hostname", unique=True)
    await db.store_domains.create_index("store_id")
    await db.categories.create_index("slug", unique=True)
    await db.menu_categories.create_index([("store_id", 1), ("sort", 1)])
    await db.menu_items.create_index([("store_id", 1), ("category_id", 1), ("sort", 1)])
    await db.review_templates.create_index("hash", unique=True)
    await db.review_templates.create_index([("rating", 1), ("language", 1), ("active", 1), ("store_ids", 1)])
    await db.review_templates.create_index([("rating", 1), ("language", 1), ("is_global", 1), ("industry", 1)])
    await db.review_templates.create_index("created_at")
    await db.review_usage.create_index("next_eligible_at")
    await db.review_usage_events.create_index([("store_id", 1), ("copied_at", -1)])
    await db.review_usage_events.create_index("template_id")
    await db.review_usage_events.create_index([("store_id", 1), ("copied_at", -1), ("template_id", 1)], name="review_analytics_store_period")
    await db.review_usage_events.create_index([("copied_at", -1), ("store_id", 1)], name="review_analytics_period")
    await db.review_templates.create_index([("active", 1), ("store_ids", 1), ("language", 1)], name="review_analytics_assigned")
    await db.review_templates.create_index([("active", 1), ("is_global", 1), ("industry", 1), ("language", 1)], name="review_analytics_global")
    await db.stores.create_index([("industry", 1), ("status", 1), ("name", 1)], name="review_analytics_store_filters")
    await db.analytics_events.create_index([("store_id", 1), ("created_at", -1)])
    await db.analytics_events.create_index([("type", 1), ("created_at", -1)])
    await db.analytics_events.create_index("created_at", expireAfterSeconds=400 * 86400, name="analytics_ttl")
    await db.stamp_programs.create_index("store_id", unique=True)
    await db.stamp_requests.create_index([("store_id", 1), ("customer_id", 1)], unique=True)
    await db.stamp_requests.create_index([("store_id", 1), ("status", 1)])
    await db.stamp_cards.create_index([("store_id", 1), ("customer_id", 1)], unique=True)
    await db.stamp_transactions.create_index("idempotency_key", unique=True)
    await db.stamp_transactions.create_index([("store_id", 1), ("created_at", -1)])
    await db.stamp_transactions.create_index("card_id")
    await db.reward_redemptions.create_index([("card_id", 1), ("cycle", 1)], unique=True)
    await db.media.create_index("store_id")
    await db.audit_logs.create_index([("created_at", -1)])
    await db.audit_logs.create_index("store_id")
    await db.catalogs.create_index([("store_id", 1), ("slug", 1)], unique=True)
    await db.menu_items.create_index([("store_id", 1), ("catalog_id", 1)])
    await db.review_topics.create_index([("key", 1), ("industry", 1)])
    await db.ai_usage_events.create_index([("store_id", 1), ("created_at", -1)])
    await db.ai_usage_events.create_index([("store_id", 1), ("session_id", 1)])
    await db.feedback_tickets.create_index([("store_id", 1), ("updated_at", -1)])
    await db.feedback_tickets.create_index("customer_id")
    await db.offers.create_index("store_id")
    await db.offer_redemptions.create_index([("store_id", 1), ("code", 1)], unique=True)
    await db.offer_redemptions.create_index([("offer_id", 1), ("customer_id", 1)])
    await db.loyalty_accounts.create_index([("store_id", 1), ("customer_id", 1)], unique=True)
    await db.loyalty_transactions.create_index("key", unique=True)
    await db.loyalty_transactions.create_index([("store_id", 1), ("created_at", -1)])
    await db.favorites.create_index([("store_id", 1), ("customer_id", 1), ("kind", 1), ("ref_id", 1)], unique=True)
    await db.customer_collections.create_index("share_id", unique=True)
    await db.customer_prefs.create_index([("store_id", 1), ("customer_id", 1)], unique=True)
    await db.notifications.create_index([("customer_id", 1), ("created_at", -1)])
    await db.campaigns.create_index([("store_id", 1), ("status", 1)])
    await db.delivery_logs.create_index([("store_id", 1), ("created_at", -1)])
    await db.qr_links.create_index("code", unique=True)
    await db.bookings.create_index([("store_id", 1), ("preferred_at", -1)])
    await db.plans.create_index("key", unique=True)
    await db.invoices.create_index("store_id")
    await db.payment_orders.create_index("order_id", unique=True)
    await db.password_resets.create_index("token_hash", unique=True)
    await db.password_resets.create_index("expires_at", expireAfterSeconds=0)
    await db.users.create_index("google_sub", unique=True, sparse=True)
    await db.gbp_reviews.create_index([("store_id", 1), ("review_id", 1)], unique=True)


async def upsert_user(email, password, name, role):
    email = email.lower()
    u = await db.users.find_one({"email": email})
    if not u:
        r = await db.users.insert_one({"email": email, "name": name, "role": role, "active": True, "token_version": 0,
                                       "password_hash": hash_password(password), "created_at": now()})
        return r.inserted_id
    return u["_id"]


async def seed_all():
    # A deliberate production import owns its records, including the admin.
    # Legacy demo environment variables must not recreate removed tenants/users.
    if await managed_bootstrap(db):
        return
    await db.settings.update_one({"_id": "global"}, {"$setOnInsert": {"cooldown_months": 6, "default_language": "en",
                                                                     "platform_name": "Amperaa Review"}}, upsert=True)
    for name, label in CATEGORIES:
        slug = name.lower().replace(" ", "-")
        await db.categories.update_one({"slug": slug}, {"$setOnInsert": {"name": name, "catalog_label": label, "created_at": now()}}, upsert=True)
    sa_email, sa_pw = os.environ.get("SUPER_ADMIN_EMAIL"), os.environ.get("SUPER_ADMIN_PASSWORD")
    if not (sa_email and sa_pw):
        log.warning("SUPER_ADMIN_EMAIL/PASSWORD not set, skipping seed")
        return
    sa_id = await upsert_user(sa_email, sa_pw, "Super Admin", "super_admin")
    demo_email, demo_pw = os.environ.get("DEMO_ADMIN_EMAIL"), os.environ.get("DEMO_ADMIN_PASSWORD")
    if not (demo_email and demo_pw):
        return
    owner_id = await upsert_user(demo_email, demo_pw, "Amperaa Owner", "store_admin")
    store = await db.stores.find_one({"slug": "amperaa-demo"})
    if store:
        await db.store_memberships.update_one({"user_id": owner_id, "store_id": store["_id"]},
                                              {"$setOnInsert": {"role": "owner", "created_at": now()}}, upsert=True)
        await migrate_v3()
        return
    features = {f: True for f in FEATURES}
    features["custom_domain"] = False
    sid = await insert_store_with_code(db, {
        "name": "Amperaa Cafe", "slug": "amperaa-demo", "industry": "cafe",
        "description": "Small-batch coffee, fresh bakes and a calm corner to work or catch up with friends.",
        "welcome_message": "Thanks for visiting! We would love to hear how your experience was.",
        "email": "info@amperaa.com", "phone": "+91 98765 43210", "whatsapp": "+919876543210",
        "website": "https://amperaa.com", "address": "12 Ring Road, Surat, Gujarat 395002",
        "maps_url": "https://maps.google.com/?q=Surat+Gujarat", "hours": "Mon–Sun · 8:00 AM – 10:00 PM",
        "google_review_url": "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
        "logo_url": "https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=200&q=70&fm=webp",
        "cover_url": "https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=1200&q=70&fm=webp",
        "favicon_url": None, "gallery": [], "primary_color": "#2563EB", "secondary_color": "#0F172A",
        "social_links": [{"platform": "instagram", "url": "https://instagram.com/amperaa"},
                         {"platform": "facebook", "url": "https://facebook.com/amperaa"},
                         {"platform": "whatsapp", "url": "https://wa.me/919876543210"},
                         {"platform": "youtube", "url": "https://youtube.com/@amperaa"}],
        "features": features, "owner_permissions": dict(DEFAULT_OWNER_PERMS), "status": "active",
        "start_date": now() - timedelta(days=1), "expiry_date": now() + timedelta(days=365),
        "default_language": "en", "catalog_label": "Menu", "created_at": now(), "updated_at": now(), "created_by": sa_id,
    })
    await db.store_memberships.update_one({"user_id": owner_id, "store_id": sid},
                                          {"$setOnInsert": {"role": "owner", "created_at": now()}}, upsert=True)
    menu = {"Coffee": [("Cappuccino", 180, "Double shot espresso with silky milk foam", "photo-1572442388796-11668a67e53d"),
                       ("Cold Brew", 220, "Steeped 16 hours, smooth and low acidity", "photo-1461023058943-07fcbe16d735"),
                       ("Flat White", 190, "Velvety microfoam over ristretto", "photo-1577968897966-3d4325b36b61")],
            "Bakery": [("Butter Croissant", 150, "Flaky, golden and baked every morning", "photo-1555507036-ab1f4038808a"),
                       ("Blueberry Muffin", 130, "Loaded with berries and a crumble top", "photo-1607958996333-41aef7caefaa")]}
    for ci, (cname, items) in enumerate(menu.items()):
        cid = (await db.menu_categories.insert_one({"store_id": sid, "name": cname, "sort": ci, "active": True, "created_at": now()})).inserted_id
        for ii, (n, p, d, img) in enumerate(items):
            await db.menu_items.insert_one({"store_id": sid, "category_id": cid, "name": n, "price": p, "description": d,
                                            "image_url": f"https://images.unsplash.com/{img}?w=400&q=70&fm=webp",
                                            "available": True, "active": True, "sort": ii, "tags": [], "created_at": now()})
    for rating, texts in TEMPLATES.items():
        for t in texts:
            await db.review_templates.update_one({"hash": text_hash(t)}, {"$setOnInsert": {
                "text": t, "rating": rating, "language": "en", "industry": "", "tags": ["general"], "source": "global",
                "is_global": True, "store_ids": [sid], "active": True, "created_by": sa_id, "created_at": now()}}, upsert=True)
    await db.stamp_programs.update_one({"store_id": sid}, {"$setOnInsert": {
        "target": 6, "reward_description": "Free coffee of your choice", "conditions": "One stamp per verified purchase above ₹150.",
        "expiry_days": 180, "active_from": None, "active_to": None, "active": True, "updated_at": now()}}, upsert=True)
    await migrate_v3()
    log.info("Seeded demo store")
