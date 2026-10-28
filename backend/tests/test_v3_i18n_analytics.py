# v3 regression: multilingual suggestions, per-store languages, branding flag, analytics date ranges, CSV language validation
import os
import re
import uuid
import requests
import pytest
from creds import SA, OWNER

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
DEVA = re.compile(r"[\u0900-\u097F]")
GUJ = re.compile(r"[\u0A80-\u0AFF]")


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
def demo_id(owner):
    return owner.get(f"{API}/auth/me").json()["stores"][0]["id"]


@pytest.fixture(scope="module")
def test_store(sa):
    slug = f"test-v3-{uuid.uuid4().hex[:6]}"
    r = sa.post(f"{API}/super/stores", json={"name": "TEST_V3 Lang", "slug": slug, "enabled_languages": ["en", "hi"],
                                              "default_language": "en"})
    assert r.status_code == 200, r.text
    st = r.json()
    yield st
    sa.patch(f"{API}/stores/{st['id']}", json={"status": "suspended"})


# --- public bootstrap / languages
def test_demo_bootstrap_has_v3_fields():
    d = requests.get(f"{API}/public/stores/amperaa-demo").json()
    assert set(d["enabled_languages"]) == {"en", "hi", "gu"}
    assert d["show_amperaa_branding"] is True


@pytest.mark.parametrize("lang,rx", [("hi", DEVA), ("gu", GUJ)])
def test_suggestions_in_language(lang, rx):
    for rating in (5, 1):
        r = requests.post(f"{API}/public/stores/amperaa-demo/suggestions",
                          json={"rating": rating, "session_id": "pytest-v3", "language": lang})
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert items, f"no {lang} suggestions for {rating}"
        assert all(rx.search(i["text"]) and i["rating"] == rating for i in items)


def test_suggestions_en_is_latin():
    r = requests.post(f"{API}/public/stores/amperaa-demo/suggestions", json={"rating": 4, "session_id": "pytest-v3", "language": "en"})
    assert r.status_code == 200
    assert all(not DEVA.search(i["text"]) and not GUJ.search(i["text"]) for i in r.json()["items"])


def test_suggestions_fr_422():
    r = requests.post(f"{API}/public/stores/amperaa-demo/suggestions", json={"rating": 5, "session_id": "pytest-v3", "language": "fr"})
    assert r.status_code == 422


def test_store_language_disable(sa, test_store):
    slug = test_store["slug"]
    body = {"rating": 5, "session_id": "pytest-v3", "language": "hi"}
    assert requests.post(f"{API}/public/stores/{slug}/suggestions", json=body).status_code == 200
    r = sa.patch(f"{API}/stores/{test_store['id']}", json={"enabled_languages": ["en"]})
    assert r.status_code == 200 and r.json()["enabled_languages"] == ["en"]
    assert requests.post(f"{API}/public/stores/{slug}/suggestions", json=body).status_code == 422
    assert requests.post(f"{API}/public/stores/{slug}/suggestions", json={**body, "language": "en"}).status_code == 200


def test_store_language_validation(sa, test_store):
    assert sa.patch(f"{API}/stores/{test_store['id']}", json={"enabled_languages": ["fr"]}).status_code == 422
    assert sa.patch(f"{API}/stores/{test_store['id']}", json={"enabled_languages": ["en"], "default_language": "gu"}).status_code == 422
    assert sa.patch(f"{API}/stores/{test_store['id']}", json={"timezone": "Mars/Base"}).status_code == 422


def test_branding_flag(sa, test_store):
    slug = test_store["slug"]
    assert sa.patch(f"{API}/stores/{test_store['id']}", json={"show_amperaa_branding": False}).status_code == 200
    assert requests.get(f"{API}/public/stores/{slug}").json()["show_amperaa_branding"] is False
    assert sa.patch(f"{API}/stores/{test_store['id']}", json={"show_amperaa_branding": True}).status_code == 200
    assert requests.get(f"{API}/public/stores/{slug}").json()["show_amperaa_branding"] is True


def test_owner_cannot_change_v3_super_fields(owner, demo_id):
    for k, v in (("enabled_languages", ["en"]), ("show_amperaa_branding", False), ("timezone", "UTC")):
        assert owner.patch(f"{API}/stores/{demo_id}", json={k: v}).status_code == 403


# --- analytics
@pytest.mark.parametrize("days", [7, 30, 90])
def test_store_analytics_days(owner, demo_id, days):
    r = owner.get(f"{API}/stores/{demo_id}/analytics", params={"days": days})
    assert r.status_code == 200, r.text
    d = r.json()
    rg = d["range"]
    assert rg["min"] and rg["start"] >= rg["min"]
    assert d["days"] == len(d["series"]) and d["days"] <= days


def test_store_analytics_custom(owner, demo_id):
    rg = owner.get(f"{API}/stores/{demo_id}/analytics").json()["range"]
    r = owner.get(f"{API}/stores/{demo_id}/analytics", params={"start": rg["min"], "end": rg["max"]})
    assert r.status_code == 200 and r.json()["range"]["start"] == rg["min"]
    assert owner.get(f"{API}/stores/{demo_id}/analytics", params={"start": "2020-01-01", "end": rg["max"]}).status_code == 422
    assert owner.get(f"{API}/stores/{demo_id}/analytics", params={"start": rg["min"], "end": "2099-01-01"}).status_code == 422
    assert owner.get(f"{API}/stores/{demo_id}/analytics", params={"start": rg["max"], "end": rg["min"]}).status_code in (200, 422)
    assert owner.get(f"{API}/stores/{demo_id}/analytics", params={"start": "bad", "end": rg["max"]}).status_code == 422


def test_super_dashboard_custom(sa):
    r = sa.get(f"{API}/super/dashboard", params={"start": "2026-01-01", "end": "2026-01-31"})
    assert r.status_code == 200, r.text
    assert r.json()["days"] == 31
    assert sa.get(f"{API}/super/dashboard", params={"start": "2020-01-01", "end": "2026-01-31"}).status_code == 422


# --- template library
def test_template_language_filter(sa):
    for lang in ("hi", "gu", "en"):
        r = sa.get(f"{API}/super/templates", params={"language": lang, "size": 50})
        assert r.status_code == 200
        items = r.json()["items"]
        assert items and all(t["language"] == lang for t in items)


def test_csv_fr_invalid(sa):
    csv = "rating,text,language,tags,industry\n5,TEST_ Ceci est un très bon avis vraiment,fr,,\n5,TEST_ बहुत अच्छा अनुभव रहा pytest only,hi,,\n"
    r = sa.post(f"{API}/super/templates/import", files={"file": ("t.csv", csv.encode(), "text/csv")},
                data={"dry_run": "true", "is_global": "false"})
    assert r.status_code == 200, r.text
    rows = r.json()["rows"]
    fr = next(x for x in rows if x["line"] == 2)
    hi = next(x for x in rows if x["line"] == 3)
    assert fr["status"] == "invalid" and "en, hi or gu" in (fr.get("error") or "")
    assert hi["status"] != "invalid"
