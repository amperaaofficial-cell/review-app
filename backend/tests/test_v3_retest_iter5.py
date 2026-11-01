# Retest of iteration_4 backend fixes: subscription validation, legacy payment, campaign re-run 409, QR on suspended store.
import os
import uuid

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
def test_store(sa):
    r = sa.post(f"{API}/super/stores", json={"name": "TEST_ Iter5 Store", "slug": f"test-it5-{RUN}"})
    assert r.status_code == 200, r.text
    st = r.json()
    yield st
    sa.patch(f"{API}/stores/{st['id']}", json={"status": "suspended"})


@pytest.fixture(scope="module")
def cust():
    s = requests.Session()
    r = s.post(f"{API}/auth/register", json={"email": f"test_it5_{RUN}@example.com", "password": "TestPass@123", "name": "TEST_ It5"})
    assert r.status_code == 200, r.text
    yield s
    s.delete(f"{API}/public/stores/{SLUG}/prefs")
    s.delete(f"{API}/auth/account")


# --- subscription validation
def test_invalid_ends_at_422(sa, test_store):
    plans = sa.get(f"{API}/super/plans").json()
    r = sa.put(f"{API}/super/stores/{test_store['id']}/subscription",
               json={"plan_key": plans[0]["key"], "cycle": "monthly", "status": "active", "ends_at": "notadate"})
    assert r.status_code == 422, r.text


def test_legacy_active_422(sa, test_store):
    r = sa.put(f"{API}/super/stores/{test_store['id']}/subscription", json={"plan_key": "legacy", "cycle": "monthly", "status": "active"})
    assert r.status_code == 422, r.text


def test_manual_payment_on_legacy_keeps_status(sa, test_store):
    r = sa.put(f"{API}/super/stores/{test_store['id']}/subscription", json={"plan_key": "legacy", "cycle": "monthly", "status": "legacy"})
    assert r.status_code == 200, r.text
    p = sa.post(f"{API}/super/stores/{test_store['id']}/payments", json={"amount": 100, "method": "upi", "reference": "TEST_ it5", "extend_cycle": True})
    assert p.status_code == 200, p.text
    st = sa.get(f"{API}/super/stores/{test_store['id']}")
    if st.status_code != 200:
        st = sa.get(f"{API}/stores/{test_store['id']}")
    sub = st.json().get("subscription") or {}
    assert sub.get("status") == "legacy", sub
    assert not sub.get("ends_at"), sub


# --- campaign re-run
def test_campaign_run_twice_409(cust, owner, sid):
    cust.put(f"{API}/public/stores/{SLUG}/prefs", json={"preferred_language": "en", "consent": True, "marketing": {"in_app": True}})
    owner.post(f"{API}/stores/{sid}/loyalty/award", json={"customer_email": f"test_it5_{RUN}@example.com", "kind": "visit", "idempotency_key": f"it5-{RUN}"})
    title = f"TEST_ it5 camp {RUN}"
    c = owner.post(f"{API}/stores/{sid}/campaigns", json={"name": title, "type": "custom", "channel": "in_app", "title": title, "body": "TEST_ body"})
    assert c.status_code == 200, c.text
    cid = c.json()["id"]
    r1 = owner.post(f"{API}/stores/{sid}/campaigns/{cid}/run")
    assert r1.status_code == 200, r1.text
    assert r1.json()["delivered"] >= 1, r1.json()
    n1 = [x for x in cust.get(f"{API}/public/notifications").json() if x["title"] == title]
    r2 = owner.post(f"{API}/stores/{sid}/campaigns/{cid}/run")
    assert r2.status_code == 409, r2.text
    n2 = [x for x in cust.get(f"{API}/public/notifications").json() if x["title"] == title]
    assert len(n1) == 1 and len(n2) == 1, (len(n1), len(n2))
    owner.delete(f"{API}/stores/{sid}/campaigns/{cid}")


# --- QR on suspended store
def test_qr_suspended_store_404(sa, test_store):
    q = sa.post(f"{API}/stores/{test_store['id']}/qr-links", json={"label": f"TEST_ qr {RUN}", "kind": "store"})
    if q.status_code != 200:
        pytest.skip(f"cannot create QR on test store: {q.status_code} {q.text}")
    code = q.json()["code"]
    before = requests.get(f"{API}/public/q/{code}", allow_redirects=False)
    print("before suspend:", before.status_code, before.headers.get("location"))
    sa.patch(f"{API}/stores/{test_store['id']}", json={"status": "suspended"})
    r = requests.get(f"{API}/public/q/{code}", allow_redirects=False)
    assert r.status_code == 404, (r.status_code, r.headers.get("location"))
    sa.patch(f"{API}/stores/{test_store['id']}", json={"status": "active"})


def test_qr_links_list_has_active_flag(owner, sid):
    q = owner.post(f"{API}/stores/{sid}/qr-links", json={"label": f"TEST_ qr2 {RUN}", "kind": "review", "target": "review"})
    assert q.status_code == 200
    owner.delete(f"{API}/stores/{sid}/qr-links/{q.json()['id']}")
    links = owner.get(f"{API}/stores/{sid}/qr-links").json()
    l = next(x for x in links if x["id"] == q.json()["id"])
    assert l["active"] is False
