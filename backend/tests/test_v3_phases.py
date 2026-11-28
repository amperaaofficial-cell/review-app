# V3 phases regression: permission engine, customer engagement (prefs/favorites/feedback/bookings/offers),
# loyalty points, campaigns, dynamic QR, analytics v3 + export, super admin billing/topics, not-configured integrations.
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from creds import SA, OWNER

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
SLUG = "amperaa-demo"
RUN = uuid.uuid4().hex[:6]


def login(email, pw):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return s


@pytest.fixture(scope="module")
def sa():
    return login(*SA)


@pytest.fixture(scope="module")
def owner():
    return login(*OWNER)


@pytest.fixture(scope="module")
def sid(owner):
    return owner.get(f"{API}/auth/me").json()["stores"][0]["id"]


@pytest.fixture(scope="module")
def cust():
    s = requests.Session()
    email = f"test_v3p_{RUN}@example.com"
    r = s.post(f"{API}/auth/register", json={"email": email, "password": "TestPass@123", "name": "TEST_ Cust"})
    assert r.status_code == 200, r.text
    s.email = email
    s.uid = r.json()["id"]
    yield s
    s.delete(f"{API}/public/stores/{SLUG}/prefs")
    s.delete(f"{API}/auth/account")


@pytest.fixture(scope="module")
def test_store(sa):
    r = sa.post(f"{API}/super/stores", json={"name": "TEST_V3P Store", "slug": f"test-v3p-{RUN}"})
    assert r.status_code == 200, r.text
    st = r.json()
    yield st
    sa.patch(f"{API}/stores/{st['id']}", json={"status": "suspended"})


# --- auth & not-configured integrations
def test_logins_and_me(sa, owner):
    assert sa.get(f"{API}/auth/me").json()["role"] == "super_admin"
    assert owner.get(f"{API}/auth/me").json()["role"] == "store_admin"


def test_auth_config_google_null():
    d = requests.get(f"{API}/auth/config").json()
    assert d.get("google_client_id") in (None, "")


def test_forgot_503():
    r = requests.post(f"{API}/auth/forgot", json={"email": "nobody@example.com"})
    assert r.status_code == 503


def test_cron_requires_bearer():
    assert requests.post(f"{API}/cron/daily").status_code == 401
    assert requests.post(f"{API}/cron/daily", headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_razorpay_order_503(owner, sid):
    r = owner.post(f"{API}/stores/{sid}/billing/razorpay/order", json={"plan_key": "starter", "cycle": "monthly"})
    assert r.status_code in (503, 422), r.text
    if r.status_code == 422:
        pytest.fail(f"razorpay order payload rejected: {r.text}")


def test_gbp_not_configured(owner, sid):
    r = owner.get(f"{API}/stores/{sid}/gbp")
    assert r.status_code in (200, 403), r.text


# --- permission engine
def test_permissions_shape(owner, sid):
    d = owner.get(f"{API}/stores/{sid}/permissions").json()
    assert d["role"] in ("owner", "manager", "staff")
    assert d["perms"]["offers"]["create"] is True


def test_lock_offers_create(sa, owner, sid):
    r = sa.put(f"{API}/super/stores/{sid}/permissions", json={"action_permissions": {"offers": {"create": False}}})
    assert r.status_code == 200 and r.json()["action_permissions"] == {"offers": {"create": False}}
    try:
        assert owner.get(f"{API}/stores/{sid}/permissions").json()["perms"]["offers"]["create"] is False
        r = owner.post(f"{API}/stores/{sid}/offers", json={"title": "TEST_ locked", "kind": "percent", "value": 5})
        assert r.status_code == 403, r.text
        # other actions still allowed
        assert owner.get(f"{API}/stores/{sid}/offers").status_code == 200
    finally:
        r = sa.put(f"{API}/super/stores/{sid}/permissions", json={"action_permissions": {}})
        assert r.status_code == 200
    assert owner.get(f"{API}/stores/{sid}/permissions").json()["perms"]["offers"]["create"] is True


def test_owner_cannot_access_other_store(owner, test_store):
    for path in ("permissions", "offers", "analytics/v3", "qr-links"):
        assert owner.get(f"{API}/stores/{test_store['id']}/{path}").status_code == 403, path


def test_owner_cannot_set_locks(owner, sid):
    assert owner.put(f"{API}/super/stores/{sid}/permissions", json={"action_permissions": {}}).status_code == 403


# --- customer engagement
def test_profile_and_prefs(cust):
    assert cust.patch(f"{API}/auth/profile", json={"name": "TEST_ Cust Renamed", "phone": "9999999999"}).status_code == 200
    assert cust.get(f"{API}/auth/me").json()["name"] == "TEST_ Cust Renamed"
    r = cust.put(f"{API}/public/stores/{SLUG}/prefs", json={"consent": True, "birthday": "1990-05-12", "preferred_language": "hi",
                                                            "favorite_note": "TEST_ oat milk", "marketing": {"in_app": True, "email": True}})
    assert r.status_code == 200, r.text
    p = cust.get(f"{API}/public/stores/{SLUG}/prefs").json()
    assert p["favorite_note"] == "TEST_ oat milk" and p["marketing"]["in_app"] is True and p["marketing"]["sms"] is False


def test_favorite_and_collection(cust):
    item = requests.get(f"{API}/public/stores/{SLUG}").json()["menu"]["items"][0]
    r = cust.post(f"{API}/public/stores/{SLUG}/favorites", json={"kind": "item", "ref_id": item["id"], "label": item["name"]})
    assert r.json() == {"saved": True}
    f = cust.get(f"{API}/public/stores/{SLUG}/favorites").json()
    assert any(x["ref_id"] == item["id"] for x in f["favorites"])
    r = cust.post(f"{API}/public/stores/{SLUG}/collections", json={"name": "TEST_ col", "item_ids": [item["id"]], "public": True})
    assert r.status_code == 200
    share = r.json()["share_id"]
    sc = requests.get(f"{API}/public/collections/{share}").json()
    assert sc["name"] == "TEST_ col" and len(sc["items"]) == 1


def test_feedback_track_reply(cust, owner, sid):
    r = cust.post(f"{API}/public/stores/{SLUG}/feedback", json={"category": "service", "message": "TEST_ slow service today", "rating": 3})
    assert r.status_code == 200, r.text
    t = r.json()
    assert t["access_key"] and t["status"] == "new"
    g = requests.get(f"{API}/public/feedback/{t['id']}", params={"key": t["access_key"]})
    assert g.status_code == 200 and g.json()["messages"][0]["text"] == "TEST_ slow service today"
    assert requests.get(f"{API}/public/feedback/{t['id']}", params={"key": "bad"}).status_code == 404
    u = owner.patch(f"{API}/stores/{sid}/feedback/{t['id']}", json={"reply": "TEST_ sorry", "note": "TEST_ internal"})
    assert u.status_code == 200, u.text
    g = requests.get(f"{API}/public/feedback/{t['id']}", params={"key": t["access_key"]}).json()
    assert [m["text"] for m in g["messages"]] == ["TEST_ slow service today", "TEST_ sorry"]  # internal hidden
    r = requests.post(f"{API}/public/feedback/{t['id']}/reply", json={"text": "TEST_ thanks", "key": t["access_key"]})
    assert r.status_code == 200 and r.json()["status"] == "open"


def test_booking(cust, owner, sid):
    at = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    r = cust.post(f"{API}/public/stores/{SLUG}/bookings", json={"service": "TEST_ table", "preferred_at": at, "name": "TEST_ B", "phone": "9999999999"})
    assert r.status_code == 200, r.text
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    assert cust.post(f"{API}/public/stores/{SLUG}/bookings", json={"service": "TEST_ x", "preferred_at": past, "name": "B", "phone": "9999999999"}).status_code == 422
    assert any(b["id"] == r.json()["id"] for b in cust.get(f"{API}/public/stores/{SLUG}/bookings/mine").json())
    assert any(b["id"] == r.json()["id"] for b in owner.get(f"{API}/stores/{sid}/bookings").json())


def test_offer_claim_and_redeem(cust, owner, sid):
    o = owner.post(f"{API}/stores/{sid}/offers", json={"title": f"TEST_ offer {RUN}", "kind": "percent", "value": 10})
    assert o.status_code == 200, o.text
    oid_ = o.json()["id"]
    try:
        assert any(x["id"] == oid_ for x in requests.get(f"{API}/public/stores/{SLUG}").json()["offers"])
        c = cust.post(f"{API}/public/stores/{SLUG}/offers/{oid_}/claim")
        assert c.status_code == 200, c.text
        code = c.json()["code"]
        assert cust.post(f"{API}/public/stores/{SLUG}/offers/{oid_}/claim").json()["code"] == code  # idempotent while open
        r = owner.post(f"{API}/stores/{sid}/offers/redeem", json={"code": code.lower()})
        assert r.status_code == 200 and r.json()["status"] == "redeemed"
        assert owner.post(f"{API}/stores/{sid}/offers/redeem", json={"code": code}).status_code == 404
        assert cust.post(f"{API}/public/stores/{SLUG}/offers/{oid_}/claim").status_code == 409
    finally:
        owner.delete(f"{API}/stores/{sid}/offers/{oid_}")


def test_points_award_idempotent(cust, owner, sid):
    cfg = owner.get(f"{API}/stores/{sid}/loyalty").json()["config"]
    assert owner.put(f"{API}/stores/{sid}/loyalty/config", json=cfg).status_code == 200
    key = f"TEST_{RUN}_visit1"
    r = owner.post(f"{API}/stores/{sid}/loyalty/award", json={"customer_email": cust.email, "kind": "visit", "idempotency_key": key})
    assert r.status_code == 200, r.text
    assert r.json()["points_added"] == int(cfg.get("points_per_visit", 10))
    r2 = owner.post(f"{API}/stores/{sid}/loyalty/award", json={"customer_email": cust.email, "kind": "visit", "idempotency_key": key})
    assert r2.status_code == 409
    me = cust.get(f"{API}/public/stores/{SLUG}/loyalty/me").json()
    assert me["account"]["visits"] == 1


def test_campaign_in_app(cust, owner, sid):
    c = owner.post(f"{API}/stores/{sid}/campaigns", json={"name": f"TEST_ camp {RUN}", "type": "custom", "channel": "in_app",
                                                         "title": f"TEST_ hello {RUN}", "body": "TEST_ body"})
    assert c.status_code == 200, c.text
    r = owner.post(f"{API}/stores/{sid}/campaigns/{c.json()['id']}/run")
    assert r.status_code == 200 and r.json()["delivered"] >= 1, r.text
    n = cust.get(f"{API}/public/notifications").json()
    assert any(x["title"] == f"TEST_ hello {RUN}" for x in n)
    e = owner.post(f"{API}/stores/{sid}/campaigns", json={"name": f"TEST_ email {RUN}", "type": "custom", "channel": "email",
                                                         "title": "TEST_ e", "body": "TEST_ body"})
    owner.post(f"{API}/stores/{sid}/campaigns/{e.json()['id']}/run")
    logs = owner.get(f"{API}/stores/{sid}/campaigns/{e.json()['id']}/logs").json()
    assert logs.get("provider_not_configured", 0) >= 1, logs


def test_prefs_delete(cust):
    assert cust.delete(f"{API}/public/stores/{SLUG}/prefs").status_code == 200
    assert cust.get(f"{API}/public/stores/{SLUG}/prefs").json() in (None, {})
    assert cust.get(f"{API}/public/stores/{SLUG}/favorites").json()["favorites"] == []


def test_dynamic_qr(owner, sid):
    q = owner.post(f"{API}/stores/{sid}/qr-links", json={"label": f"TEST_ qr {RUN}", "kind": "review", "target": "review"})
    assert q.status_code == 200, q.text
    code = q.json()["code"]
    r = requests.get(f"{API}/public/q/{code}", allow_redirects=False)
    from urllib.parse import urlsplit
    assert r.status_code == 302 and urlsplit(r.headers["location"]).path == f"/s/{SLUG}/review", r.headers.get("location")
    links = owner.get(f"{API}/stores/{sid}/qr-links").json()
    assert next(l for l in links if l["code"] == code)["scans"] == 1
    owner.delete(f"{API}/stores/{sid}/qr-links/{q.json()['id']}")
    assert requests.get(f"{API}/public/q/{code}", allow_redirects=False).status_code == 404


# --- analytics v3
@pytest.mark.parametrize("days", [7, 30, 90])
def test_analytics_days(owner, sid, days):
    r = owner.get(f"{API}/stores/{sid}/analytics/v3", params={"days": days})
    assert r.status_code == 200, r.text
    d = r.json()
    for k in ("totals", "series", "customers", "offers", "qr", "ai", "previous"):
        assert k in d


def test_analytics_custom_and_oob(owner, sid):
    t = datetime.now(timezone.utc).date()
    r = owner.get(f"{API}/stores/{sid}/analytics/v3", params={"start": str(t - timedelta(days=3)), "end": str(t)})
    assert r.status_code == 200, r.text
    r = owner.get(f"{API}/stores/{sid}/analytics/v3", params={"start": "2001-01-01", "end": "2001-01-05"})
    assert r.status_code == 422
    r = owner.get(f"{API}/stores/{sid}/analytics/v3", params={"start": str(t), "end": str(t + timedelta(days=400))})
    assert r.status_code == 422


@pytest.mark.parametrize("fmt,ctype", [("csv", "text/csv"), ("xlsx", "spreadsheetml")])
def test_export(owner, sid, fmt, ctype):
    r = owner.get(f"{API}/stores/{sid}/analytics/export", params={"fmt": fmt, "days": 30})
    assert r.status_code == 200 and ctype in r.headers["content-type"] and len(r.content) > 50


# --- super admin
def test_super_lists(sa):
    for p in ("super/plans", "super/topics", "super/ai", "super/resellers", "super/permission-schema"):
        assert sa.get(f"{API}/{p}").status_code == 200, p


def test_topic_crud(sa):
    r = sa.post(f"{API}/super/topics", json={"key": f"test_{RUN}", "labels": {"en": "TEST_ Topic", "hi": "टेस्ट", "gu": "ટેસ્ટ"}})
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    assert sa.patch(f"{API}/super/topics/{tid}", json={"key": f"test_{RUN}", "labels": {"en": "TEST_ Topic2"}}).status_code == 200
    assert any(t["id"] == tid and t["labels"]["en"] == "TEST_ Topic2" for t in sa.get(f"{API}/super/topics").json())
    assert sa.delete(f"{API}/super/topics/{tid}").status_code == 200
    assert not any(t["id"] == tid for t in sa.get(f"{API}/super/topics").json())


def test_subscription_and_manual_payment(sa, test_store):
    plans = sa.get(f"{API}/super/plans").json()
    assert plans, "no plans seeded"
    r = sa.put(f"{API}/super/stores/{test_store['id']}/subscription", json={"plan_key": plans[0]["key"], "cycle": "monthly", "status": "active"})
    assert r.status_code == 200, r.text
    p = sa.post(f"{API}/super/stores/{test_store['id']}/payments", json={"amount": 499, "method": "upi", "reference": "TEST_ ref"})
    assert p.status_code == 200 and p.json()["number"].startswith("AMP-"), p.text
    b = sa.get(f"{API}/stores/{test_store['id']}/billing").json()
    assert any(i["id"] == p.json()["id"] for i in b["invoices"]) and b["razorpay_ready"] is False
    leg = sa.put(f"{API}/super/stores/{test_store['id']}/subscription", json={"plan_key": "legacy", "cycle": "monthly", "status": "legacy"})
    assert leg.status_code == 200, leg.text


def test_old_menu_patch_keeps_gallery(owner, sid):
    item = owner.post(f"{API}/stores/{sid}/menu/items", json={"name": f"TEST_ item {RUN}", "price": 10,
                                                              "images": [{"url": "https://example.com/a.jpg"}, {"url": "https://example.com/b.jpg"}],
                                                              "variants": [{"name": "Large", "price": 20}]})
    assert item.status_code == 200, item.text
    it = item.json()
    try:
        body = {"name": it["name"] + " v2", "category_id": None, "description": "", "price": 11, "image_url": it.get("image_url"),
                "available": True, "active": True, "sort": 0, "tags": []}
        r = owner.patch(f"{API}/stores/{sid}/menu/items/{it['id']}", json=body)
        assert r.status_code == 200, r.text
        d = r.json()
        assert len(d.get("images") or []) == 2 and len(d.get("variants") or []) == 1, d
    finally:
        owner.delete(f"{API}/stores/{sid}/menu/items/{it['id']}")
