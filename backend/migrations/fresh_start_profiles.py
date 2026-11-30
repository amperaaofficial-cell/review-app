"""Source-based store records for the fresh-start package; no testimonials generated."""
import concurrent.futures
import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import requests
from argon2 import PasswordHasher
from bson import ObjectId

ASSET_CACHE = Path(__file__).resolve().parents[2] / ".local-migrations" / "three-stores-20261130" / "assets"
FEATURES = ["reviews", "review_voice_input", "qr_codes", "menu_catalog", "social_links", "stamp_cards", "rewards",
            "customer_auth", "analytics", "custom_domain", "ai_assist", "feedback", "offers", "campaigns", "bookings",
            "google_business", "favorites", "points", "widgets", "page_builder", "notifications", "ordering", "room_bookings"]

ACCOUNT_ROLES = {
    "amperaa@gmail.com": ("Amperaa Admin", "store_admin"),
    "gym@gmail.com": ("Fitness Admin", "store_admin"),
    "archit@gmail.com": ("Archit", "store_admin"),
    "staff1@gmail.com": ("Cafe Staff 1", "store_admin"),
    "staff2@gmail.com": ("Cafe Staff 2", "store_admin"),
    "customer1@gmail.com": ("Customer 1", "customer"),
    "customer2@gmail.com": ("Customer 2", "customer"),
}


def timestamp():
    # MongoDB stores millisecond precision; keep protected plan roundtrips exact.
    now = datetime.now(timezone.utc)
    return now.replace(microsecond=(now.microsecond // 1000) * 1000)


def canonical_image(url):
    parsed = urlsplit(url)
    return urlunsplit((parsed.scheme, parsed.netloc.lower(), parsed.path, "", ""))


def image_asset(url, sid, purpose, source_page, *, illustrative=False):
    response = requests.get(url, timeout=30)
    response.raise_for_status()
    content_type = response.headers.get("content-type", "").split(";")[0]
    if not content_type.startswith("image/") or len(response.content) < 100:
        raise ValueError("Image URL did not return a usable image: " + url)
    digest = hashlib.sha256(response.content).hexdigest()
    suffix = ".svg" if "svg" in content_type else ".png" if "png" in content_type else ".webp" if "webp" in content_type else ".jpg"
    ASSET_CACHE.mkdir(parents=True, exist_ok=True)
    path = ASSET_CACHE / (digest + suffix)
    path.write_bytes(response.content)
    return {"store_id": sid, "purpose": purpose, "url": url, "canonical_url": canonical_image(url), "sha256": digest,
            "content_type": content_type, "bytes": len(response.content), "local_file": str(path), "source_page": source_page,
            "illustrative_stock_photo": illustrative, "verified_at": timestamp().isoformat()}


def topic(sid, industry, key, label, when):
    return {"_id": ObjectId(), "key": key, "industry": industry, "store_ids": [sid], "labels": {"en": label},
            "prompts": {"en": "Tell us about your experience with " + label.lower() + "."}, "ai_context": "",
            "ratings": [1, 2, 3, 4, 5], "active": True, "created_at": when}


def build_collections(admin, passwords):
    if set(passwords) != set(ACCOUNT_ROLES) or any(not isinstance(p, str) or len(p) < 8 for p in passwords.values()):
        raise ValueError("Provide exactly the seven requested account passwords via stdin")
    if admin["email"] in ACCOUNT_ROLES:
        raise ValueError("A requested new account collides with the preserved super admin")
    when = timestamp()
    ph = PasswordHasher()
    users = [{"_id": ObjectId(), "email": email, "name": name, "role": role, "active": True, "token_version": 0,
              "password_hash": ph.hash(passwords[email]), "created_at": when, "updated_at": when}
             for email, (name, role) in ACCOUNT_ROLES.items()]
    accounts = {u["email"]: u for u in users}
    sources = [
        {"url": "https://amperaa.com/", "kind": "user_owned_business_reference", "retrieved_at": when.isoformat()},
        {"url": "https://www.cluboneiros.com/", "kind": "official_gym_reference", "retrieved_at": when.isoformat()},
        {"url": "https://www.cluboneiros.com/our-clubs", "kind": "location_reference", "retrieved_at": when.isoformat()},
        {"url": "https://www.oneiroscafe.com/", "kind": "official_cafe_reference", "retrieved_at": when.isoformat()},
        {"url": "https://www.oneiroscafe.com/products.json?limit=250", "kind": "public_menu_feed", "retrieved_at": when.isoformat()},
        {"url": "https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places", "kind": "review_source_limit", "note": "Public Place Details returns at most five reviews; no bulk review corpus is available from this endpoint."},
    ]
    specs = [
        {"name": "Amperaa — Technology and Brand Solutions", "slug": "amperaa", "code": 1001, "industry": "technology",
         "primary": "#0B0C0E", "secondary": "#CCFF00", "owner": "amperaa@gmail.com", "website": "https://amperaa.com/",
         "description": "Digital design, web and commerce engineering, custom software and practical AI automation. Based in Rajkot, Amperaa helps businesses turn ideas into useful digital products and stronger brands.",
         "email": "info@amperaa.com", "phone": "+91 909 909 2413", "address": "Rajkot, Gujarat, India",
         "hours": "Mon–Sat: 9:00 AM–7:00 PM", "label": "Services",
         "topics": [("web_development", "Web development"), ("branding", "Branding"), ("ai_automation", "AI automation"), ("communication", "Communication"), ("project_delivery", "Project delivery")]},
        {"name": "Oneiros Sports Club", "slug": "oneiros-sports-club", "code": 1002, "industry": "gym",
         "primary": "#0A1628", "secondary": "#F0561D", "owner": "gym@gmail.com", "website": "https://www.cluboneiros.com/",
         "description": "Strength training, fitness studios and sports facilities at Oneiros. Explore the Adajan club, speak with the team about your training goals and discover options for individual and family fitness.",
         "email": "sales@cluboneiros.com", "phone": "+91 76900 94003",
         "address": "Opp. McDonald's, near Riverdale Circle, L.P. Savani Road, Adajan, Surat, Gujarat 395009",
         "hours": "Daily: 6:00 AM–11:00 PM", "label": "Training & Memberships",
         "topics": [("body_building", "Body building"), ("weight_gain", "Weight gaining"), ("trainers", "Trainers"), ("equipment", "Equipment"), ("interior", "Interior")]},
        {"name": "Oneiros Sports Café", "slug": "oneiros-sports-cafe", "code": 1003, "industry": "cafe",
         "primary": "#245B43", "secondary": "#D9A64C", "owner": "archit@gmail.com", "website": "https://www.oneiroscafe.com/",
         "description": "A health-focused café in Adajan serving balanced meals, colourful salads, fresh juices, shakes and desserts. Browse the kitchen and beverage menus, then order from your table.",
         "email": None, "phone": "+91 75750 42000",
         "address": "Near Riverdale Circle, L.P. Savani Road, Adajan, Surat, Gujarat 395009",
         "hours": "Mon–Fri: 8:00 AM–9:30 PM; Sunday: 1:00 PM–5:00 PM. Confirm Saturday hours with the café.", "label": "Menu",
         "topics": [("food_quality", "Food quality"), ("beverages", "Beverages"), ("service", "Service"), ("ambience", "Ambience"), ("value", "Value for money")]},
    ]
    stores = []
    for spec in specs:
        sid = ObjectId()
        enabled = {"reviews", "qr_codes", "menu_catalog", "social_links", "customer_auth", "analytics", "feedback", "favorites", "widgets", "page_builder", "notifications", "google_business"}
        if spec["industry"] == "cafe":
            enabled |= {"ordering", "stamp_cards", "points", "rewards", "offers"}
        if spec["industry"] == "gym":
            enabled |= {"offers"}
        store = {"_id": sid, "name": spec["name"], "slug": spec["slug"], "store_code": spec["code"], "industry": spec["industry"],
                 "description": spec["description"], "welcome_message": "Welcome. Explore what we offer and share feedback based on your own experience.",
                 "primary_color": spec["primary"], "secondary_color": spec["secondary"], "website": spec["website"], "email": spec["email"],
                 "phone": spec["phone"], "whatsapp": "+" + re.sub(r"\D", "", spec["phone"]), "address": spec["address"], "hours": spec["hours"],
                 "maps_url": "https://www.google.com/maps/search/?api=1&query=" + requests.utils.quote(spec["name"] + " " + spec["address"]),
                 "google_review_url": None, "features": {key: key in enabled for key in FEATURES}, "active": True, "status": "active",
                 "owner_permissions": {key: True for key in ["edit_profile", "edit_branding", "edit_social", "manage_menu", "manage_stamps"]},
                 "action_permissions": {}, "default_language": "en", "enabled_languages": ["en"], "show_amperaa_branding": True,
                 "catalog_label": spec["label"], "currency": "INR", "timezone": "Asia/Kolkata", "social_links": [],
                 "subscription": {"plan_key": "managed-business", "plan_name": "Business", "status": "legacy"},
                 "home_sections": [{"key": key, "visible": True} for key in ["featured", "catalogs", "review_cta", "gallery", "info"]],
                 "ordering_enabled": spec["industry"] == "cafe", "ai": {"mode": "disabled"},
                 "created_at": when, "updated_at": when, "created_by": admin["_id"], "reference_source": spec["website"]}
        stores.append(store)
    company, gym, cafe = stores
    cafe["loyalty_config"] = {"points_enabled": False, "points_per_visit": 0, "points_per_100": 0,
                              "birthday_points": 0, "tiers": [], "milestones": []}
    company["social_links"] = [{"platform": "instagram", "url": "https://instagram.com/amperaa"}, {"platform": "facebook", "url": "https://facebook.com/amperaa"}]
    gym["social_links"] = [{"platform": "instagram", "url": "https://www.instagram.com/oneiros_sportsclub/"}]
    data = {name: [] for name in ["categories", "catalogs", "menu_categories", "menu_items", "store_memberships", "review_topics", "qr_links", "store_customers", "stamp_programs", "offers", "review_templates", "gbp_reviews"]}
    data["users"], data["stores"] = users, stores
    for spec, store in zip(specs, stores):
        data["categories"].append({"_id": ObjectId(), "name": spec["industry"].title(), "slug": spec["industry"], "catalog_label": spec["label"], "created_at": when})
        data["store_memberships"].append({"_id": ObjectId(), "store_id": store["_id"], "user_id": accounts[spec["owner"]]["_id"], "role": "owner", "created_at": when})
        for key, label in spec["topics"]:
            data["review_topics"].append(topic(store["_id"], store["industry"], key, label, when))
    for email in ("staff1@gmail.com", "staff2@gmail.com"):
        data["store_memberships"].append({"_id": ObjectId(), "store_id": cafe["_id"], "user_id": accounts[email]["_id"], "role": "staff", "created_at": when,
            "service_permissions": {"orders": True, "room_bookings": False, "ordering_controls": True, "customers_view": True, "customers_edit": False, "customers_create": False, "customers_delete": False}})
    for email in ("customer1@gmail.com", "customer2@gmail.com"):
        for store in (gym, cafe):
            user = accounts[email]
            data["store_customers"].append({"_id": ObjectId(), "store_id": store["_id"], "customer_id": user["_id"], "identity_key": "account:" + str(user["_id"]),
                "name": user["name"], "phone": "", "normalized_phone": "", "email": email, "normalized_email": email, "notes": "", "active": True,
                "source": "account", "version": 1, "created_at": when, "updated_at": when})

    assets, jobs = [], []
    def asset(store, purpose, url, page, illustrative=False):
        jobs.append((url, store["_id"], purpose, page, illustrative))
        return url

    company["logo_url"] = asset(company, "logo", "https://amperaa.com/logo.svg", "https://amperaa.com/")
    company["cover_url"] = asset(company, "cover", "https://images.unsplash.com/photo-1676116777245-1cc40079cd38?w=1400&q=85&fit=crop", "https://amperaa.com/", True)
    company["gallery"] = [asset(company, "gallery", "https://images.unsplash.com/" + photo + "?w=1000&q=85&fit=crop", "https://amperaa.com/", True) for photo in ["photo-1534670007418-fbb7f6cf32c3", "photo-1729179664948-5fd079d6fee4"]]
    gym_base = "https://www.cluboneiros.com/oneiros/"
    gym["logo_url"] = asset(gym, "logo", gym_base + "logo-black.png", gym["website"])
    gym["cover_url"] = asset(gym, "cover", gym_base + "adajan-hero.jpg", gym["website"])
    gym["gallery"] = [asset(gym, "gallery", gym_base + image, gym["website"]) for image in ["adajan-ext.jpg", "adajan-gym.jpg", "adajan-swimming.jpg", "adajan-kids-arena.jpg"]]
    cafe_base = "https://www.oneiroscafe.com/cdn/shop/files/"
    cafe["logo_url"] = asset(cafe, "logo", cafe_base + "Oneiros-The-Sports-Cafe_white_png.png?v=1769682092&width=400", cafe["website"])
    cafe["cover_url"] = asset(cafe, "cover", cafe_base + "Web_1_3be49268-8713-46a0-b153-1636e4cf3812.jpg?v=1770384801&width=1600", cafe["website"])
    cafe["gallery"] = [asset(cafe, "gallery", cafe_base + image + "?width=1200", cafe["website"]) for image in ["DSC01594.jpg", "DSC02882.jpg"]]

    catalogs, categories = {}, {}
    def category(store, catalog_name, category_name, catalog_type):
        key = (store["_id"], catalog_name)
        if key not in catalogs:
            catalogs[key] = ObjectId()
            data["catalogs"].append({"_id": catalogs[key], "store_id": store["_id"], "name": catalog_name, "slug": re.sub(r"[^a-z0-9]+", "-", catalog_name.lower()).strip("-"),
                "type": catalog_type, "description": "Explore " + catalog_name.lower() + ".", "active": True, "sort": len(catalogs), "translations": {}, "created_at": when})
        cat_key = (store["_id"], catalog_name, category_name)
        if cat_key not in categories:
            categories[cat_key] = ObjectId()
            data["menu_categories"].append({"_id": categories[cat_key], "store_id": store["_id"], "catalog_id": catalogs[key], "name": category_name, "sort": len(categories), "active": True, "created_at": when})
        return catalogs[key], categories[cat_key]

    def item(store, catalog_name, category_name, title, description, image, *, price=None, kind="display", catalog_type="services", source=None, featured=False):
        catalog_id, category_id = category(store, catalog_name, category_name, catalog_type)
        image = asset(store, "item:" + title, image, source or store["website"], store["industry"] == "technology")
        data["menu_items"].append({"_id": ObjectId(), "store_id": store["_id"], "catalog_id": catalog_id, "category_id": category_id,
            "name": title, "description": description, "short_description": description[:160], "price": price, "image_url": image,
            "images": [{"url": image, "alt": title}], "service_kind": kind, "available": True, "active": True, "sort": len(data["menu_items"]),
            "featured": featured, "bestseller": False, "tags": [], "allergens": [], "variants": [], "translations": {}, "reference_source": source or store["website"], "created_at": when, "updated_at": when})

    company_services = [
        ("Web Development", "Websites and applications designed around your audience and business workflows.", "photo-1498050108023-c5249f4df085"),
        ("Brand Identity & Design", "Visual identity and interface design shaped around a clear brand direction.", "photo-1561070791-2526d30994b5"),
        ("Shopify Commerce", "Storefront design, commerce integrations and conversion-focused customer journeys.", "photo-1460925895917-afdab827c52f"),
        ("Custom Software", "Practical software for internal operations and customer-facing digital products.", "photo-1519389950473-47ba0277781c"),
        ("AI & Workflow Automation", "Lead capture, support and document workflows with human oversight where it matters.", "photo-1677442136019-21780ecad995"),
        ("Digital Marketing & Creative", "Content, campaigns and creative assets tailored to your business goals.", "photo-1553877522-43269d4ea984"),
    ]
    for title, description, photo in company_services:
        item(company, "Digital Services", "Design & Technology", title, description, "https://images.unsplash.com/" + photo + "?w=1000&q=85&fit=crop", featured=True)
    for title, description, image in [
        ("Strength & Conditioning", "Explore strength training equipment and guidance for your fitness goals.", "fac-gym.jpg"),
        ("Fitness Studio", "Discover studio-based movement, conditioning and group fitness options.", "fac-fitness-studio.jpg"),
        ("Yoga & Mobility", "Ask the club team about the current studio and mobility schedule.", "kat-yoga.png"),
        ("Sports & Badminton", "Explore sports facilities and enquire about current coaching availability.", "kat-badminton.jpg"),
        ("Recovery & Wellness", "Learn about the club's recovery spaces and facilities.", "fac-recovery.jpg"),
        ("Family Fitness", "Explore family-oriented membership options with the reception team.", "blue-family-four.jpg"),
    ]:
        item(gym, "Fitness & Club Facilities", "Training & Wellness", title, description, gym_base + image, featured=True)

    response = requests.get("https://www.oneiroscafe.com/products.json?limit=250", timeout=30)
    response.raise_for_status()
    products = response.json()["products"]
    used_images = {canonical_image(job[0]) for job in jobs if job[1] == cafe["_id"]}
    for product in products:
        photo = next((image["src"] for image in product.get("images", []) if canonical_image(image["src"]) not in used_images), None)
        if not photo:
            continue  # Omit products lacking a distinct real dish photograph.
        variants = product.get("variants") or []
        if not variants or float(variants[0]["price"]) <= 0:
            continue
        used_images.add(canonical_image(photo))
        category_name = product.get("product_type") or "Kitchen"
        catalog_name = "Beverages" if category_name in ("Juices", "Shakes", "Smoothie Bowls") else "Desserts" if category_name == "Desserts" else "Kitchen"
        source = cafe["website"] + "products/" + product["handle"]
        # Names/prices/photos are factual source data; descriptions are original.
        description = product["title"] + ". Explore this " + category_name.lower() + " selection from the Oneiros menu."
        item(cafe, catalog_name, category_name, product["title"], description, photo, price=float(variants[0]["price"]), kind="menu", catalog_type="menu", source=source, featured=len([r for r in data["menu_items"] if r["store_id"] == cafe["_id"]]) < 6)

    def verify_asset(job):
        url, sid, purpose, page, illustrative = job
        return image_asset(url, sid, purpose, page, illustrative=illustrative)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        assets = list(executor.map(verify_asset, jobs))

    for store in stores:
        for kind, label, target in [("store", "Store front", ""), ("review", "Share feedback", ""), ("catalog", "Browse catalog", ""), ("feedback", "Private feedback", "")]:
            data["qr_links"].append({"_id": ObjectId(), "store_id": store["_id"], "label": label, "kind": kind, "target": target,
                "code": "FS" + str(store["store_code"]) + {"store": "S", "review": "R", "catalog": "C", "feedback": "F"}[kind],
                "source": "in_store", "campaign": "", "template": "minimal", "active": True, "created_at": when})
    for number in range(1, 9):
        data["qr_links"].append({"_id": ObjectId(), "store_id": cafe["_id"], "label": "Table " + str(number), "kind": "table", "target": "",
            "code": "FS1003T" + str(number), "source": "table", "campaign": "", "template": "classic", "active": True, "ordering_enabled": True, "created_at": when})
    data["stamp_programs"].append({"_id": ObjectId(), "store_id": cafe["_id"], "name": "Cafe loyalty", "target": 6,
        "reward_description": "Reward details will be set by the cafe team", "active": False, "created_at": when, "updated_at": when})
    # No fabricated purchases, bookings, payments, customer reviews or ratings.
    return data, assets, sources
