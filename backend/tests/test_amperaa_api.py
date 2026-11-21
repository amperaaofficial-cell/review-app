# Amperaa Review - API regression tests (auth, tenant isolation, reviews/copy cooldown, library, flags, menu, stamps, domains, media)
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
from creds import SA, OWNER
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
def demo_id(owner):
    return owner.get(f"{API}/auth/me").json()["stores"][0]["id"]


@pytest.fixture(scope="module")
def test_store(sa):
    r = sa.post(f"{API}/super/stores", json={
        "name": f"TEST_Store {RUN}", "slug": f"test-store-{RUN}", "primary_color": "#E11D48",
        "welcome_message": "TEST welcome", "google_review_url": "https://example.com/review",
        "social_links": [{"platform": "instagram", "url": "https://instagram.com/test"}]})
    assert r.status_code == 200, r.text
    s = r.json()
    yield s
    sa.patch(f"{API}/stores/{s['id']}", json={"status": "suspended"})


# ---- auth ----
class TestAuth:
    def test_login_roles(self):
        r = requests.post(f"{API}/auth/login", json={"email": SA[0], "password": SA[1]})
        assert r.status_code == 200 and r.json()["role"] == "super_admin"
        sc = r.headers.get("set-cookie", "")
        assert "access_token" in sc and "HttpOnly" in sc
        r = requests.post(f"{API}/auth/login", json={"email": OWNER[0], "password": OWNER[1]})
        assert r.json()["role"] == "store_admin" and r.json()["stores"][0]["slug"] == SLUG

    def test_wrong_password(self):
        r = requests.post(f"{API}/auth/login", json={"email": f"test_nouser_{RUN}@x.com", "password": "bad"})
        assert r.status_code == 401

    def test_non_super_forbidden(self, owner):
        for p in ("dashboard", "stores", "templates", "domains", "usage"):
            assert owner.get(f"{API}/super/{p}").status_code == 403

    def test_unauth(self):
        assert requests.get(f"{API}/auth/me").status_code == 401


# ---- stores / isolation ----
class TestStores:
    def test_create_and_public(self, sa, test_store):
        assert test_store["primary_color"] == "#E11D48"
        r = requests.get(f"{API}/public/stores/{test_store['slug']}")
        assert r.status_code == 200
        d = r.json()
        assert d["name"] == test_store["name"] and d["welcome_message"] == "TEST welcome"
        assert d["social_links"][0]["platform"] == "instagram"

    def test_isolation(self, owner, test_store):
        sid = test_store["id"]
        assert owner.get(f"{API}/stores/{sid}").status_code == 403
        assert owner.patch(f"{API}/stores/{sid}", json={"name": "hacked"}).status_code == 403
        assert owner.get(f"{API}/stores/{sid}/analytics").status_code == 403
        assert owner.get(f"{API}/stores/{sid}/menu").status_code == 403
        assert owner.get(f"{API}/stores/{sid}/stamps").status_code == 403

    def test_super_only_fields(self, owner, demo_id):
        for body in ({"features": {"reviews": False}}, {"slug": "hijack"}, {"status": "suspended"}):
            assert owner.patch(f"{API}/stores/{demo_id}", json=body).status_code == 403

    def test_lockout_after_5(self):
        em = f"test_lock_{RUN}@example.com"
        codes = [requests.post(f"{API}/auth/login", json={"email": em, "password": "bad"}).status_code for _ in range(6)]
        assert codes[:5] == [401] * 5 and codes[5] == 429

    def test_change_password_roundtrip(self):
        s = requests.Session()
        em = f"test_pw_{RUN}@example.com"
        assert s.post(f"{API}/auth/register", json={"email": em, "password": "Test@12345", "name": "TEST pw"}).status_code == 200
        assert s.post(f"{API}/auth/change-password", json={"current_password": "wrong", "new_password": "Test@99999"}).status_code == 400
        assert s.post(f"{API}/auth/change-password", json={"current_password": "Test@12345", "new_password": "Test@99999"}).status_code == 200
        assert s.get(f"{API}/auth/me").status_code == 200
        assert requests.post(f"{API}/auth/login", json={"email": em, "password": "Test@99999"}).status_code == 200

    def test_cors(self):
        r = requests.options(f"{API}/auth/login", headers={"Origin": BASE_URL, "Access-Control-Request-Method": "POST"})
        assert r.headers.get("access-control-allow-origin") == BASE_URL
        assert r.headers.get("access-control-allow-credentials") == "true"

    def test_owner_perm_blocks_edit(self, sa, owner, demo_id):
        st = sa.get(f"{API}/stores/{demo_id}").json()
        perms = dict(st["owner_permissions"])
        try:
            sa.patch(f"{API}/stores/{demo_id}", json={"owner_permissions": {**perms, "edit_profile": False}})
            r = owner.patch(f"{API}/stores/{demo_id}", json={"description": st["description"]})
            assert r.status_code == 403
        finally:
            sa.patch(f"{API}/stores/{demo_id}", json={"owner_permissions": perms})
        r = owner.patch(f"{API}/stores/{demo_id}", json={"description": st["description"]})
        assert r.status_code == 200


# ---- reviews ----
class TestReviews:
    def test_suggestions_each_rating(self):
        for rating in range(1, 6):
            r = requests.post(f"{API}/public/stores/{SLUG}/suggestions", json={"rating": rating, "session_id": f"pytest-{RUN}"})
            assert r.status_code == 200
            items = r.json()["items"]
            assert 1 <= len(items) <= 3
            assert all(i["rating"] == rating for i in items)

    def test_regenerate_differs(self):
        r1 = requests.post(f"{API}/public/stores/{SLUG}/suggestions", json={"rating": 4, "session_id": f"pytest-{RUN}"}).json()
        ids = [i["id"] for i in r1["items"]]
        r2 = requests.post(f"{API}/public/stores/{SLUG}/suggestions",
                           json={"rating": 4, "session_id": f"pytest-{RUN}", "exclude_ids": ids, "regenerate": True}).json()
        assert not set(ids) & {i["id"] for i in r2["items"]}

    def test_copy_cooldown_global(self, sa, test_store):
        r = requests.post(f"{API}/public/stores/{SLUG}/suggestions", json={"rating": 5, "session_id": f"pytest-{RUN}"}).json()
        tid = r["items"][0]["id"]
        c = requests.post(f"{API}/public/stores/{SLUG}/copy", json={"template_id": tid, "session_id": f"pytest-{RUN}"})
        assert c.status_code == 200, c.text
        assert c.json()["next_eligible_at"][:4] in ("2026", "2027")
        # second copy same store
        assert requests.post(f"{API}/public/stores/{SLUG}/copy", json={"template_id": tid, "session_id": f"pytest-{RUN}"}).status_code == 409
        # assign to other store and copy there -> 409
        a = sa.post(f"{API}/super/templates/assign", json={"template_ids": [tid], "store_ids": [test_store["id"]]})
        assert a.status_code == 200
        c3 = requests.post(f"{API}/public/stores/{test_store['slug']}/copy", json={"template_id": tid, "session_id": f"pytest-{RUN}"})
        assert c3.status_code == 409, c3.text
        # shown in library cooldown filter and usage page
        lib = sa.get(f"{API}/super/templates", params={"usage": "cooldown", "size": 100}).json()
        assert tid in [t["id"] for t in lib["items"]]
        us = sa.get(f"{API}/super/usage").json()
        assert any(i.get("text") == c.json()["text"] for i in us["items"])
        # not offered again
        for _ in range(3):
            s = requests.post(f"{API}/public/stores/{SLUG}/suggestions", json={"rating": 5, "session_id": f"pytest-{RUN}"}).json()
            assert tid not in [i["id"] for i in s["items"]]

    def test_events_and_analytics(self, owner, demo_id):
        for t in ("page_view", "rating_select", "google_open"):
            r = requests.post(f"{API}/public/stores/{SLUG}/events", json={"type": t, "session_id": f"pytest-{RUN}", "rating": 5})
            assert r.status_code == 200
        a = owner.get(f"{API}/stores/{demo_id}/analytics").json()
        assert a["totals"].get("page_view", 0) >= 1 and a["totals"].get("google_open", 0) >= 1
        assert requests.post(f"{API}/public/stores/{SLUG}/events", json={"type": "bogus", "session_id": "abcdefg"}).status_code == 422

    def test_go_redirect(self):
        r = requests.get(f"{API}/public/go/{SLUG}", allow_redirects=False)
        assert r.status_code == 302 and "google.com" in r.headers["location"]


# ---- template library ----
CSV = ('rating,text,language,tags,industry\n'
       f'5,"TEST_{RUN} great coffee, friendly staff, nice vibe",en,test,\n'
       f'4,"TEST_{RUN} multi line\nreview text here",en,test,\n'
       f'7,"TEST_{RUN} invalid rating row text",en,test,\n'
       f'5,"TEST_{RUN} great coffee, friendly staff, nice vibe",en,test,\n')


class TestLibrary:
    def test_import_preview_and_confirm(self, sa):
        f = {"file": ("t.csv", CSV.encode(), "text/csv")}
        r = sa.post(f"{API}/super/templates/import", files=f, data={"dry_run": "true", "is_global": "false"})
        assert r.status_code == 200, r.text
        assert r.json()["summary"] == {"new": 2, "duplicate": 1, "invalid": 1}
        assert "\n" in r.json()["rows"][1]["text"]
        r = sa.post(f"{API}/super/templates/import", files={"file": ("t.csv", CSV.encode(), "text/csv")},
                    data={"dry_run": "false", "is_global": "false"})
        assert r.json() == {"created": 2, "skipped": 1, "invalid": 1}
        lst = sa.get(f"{API}/super/templates", params={"q": f"TEST_{RUN}"}).json()
        assert lst["total"] == 2
        for t in lst["items"]:
            assert sa.delete(f"{API}/super/templates/{t['id']}").status_code == 200

    def test_crud_and_dup(self, sa):
        body = {"text": f"TEST_{RUN} manual template text", "rating": 3, "is_global": False}
        r = sa.post(f"{API}/super/templates", json=body)
        assert r.status_code == 200
        tid = r.json()["id"]
        assert sa.post(f"{API}/super/templates", json={**body, "text": body["text"].upper() + "!"}).status_code == 409
        e = sa.patch(f"{API}/super/templates/{tid}", json={**body, "rating": 2})
        assert e.status_code == 200 and e.json()["rating"] == 2
        assert sa.delete(f"{API}/super/templates/{tid}").status_code == 200
        assert sa.delete(f"{API}/super/templates/{tid}").status_code == 404

    def test_bulk_delete_templates(self, sa):
        b1 = {"text": f"TEST_{RUN} bulk delete 1 text sample", "rating": 4, "is_global": False}
        b2 = {"text": f"TEST_{RUN} bulk delete 2 text sample", "rating": 5, "is_global": False}
        r1 = sa.post(f"{API}/super/templates", json=b1)
        r2 = sa.post(f"{API}/super/templates", json=b2)
        assert r1.status_code == 200 and r2.status_code == 200
        t1, t2 = r1.json()["id"], r2.json()["id"]
        d = sa.post(f"{API}/super/templates/bulk-delete", json={"template_ids": [t1, t2]})
        assert d.status_code == 200
        assert d.json()["deleted"] == 2
        assert sa.delete(f"{API}/super/templates/{t1}").status_code == 404
        assert sa.delete(f"{API}/super/templates/{t2}").status_code == 404

    def test_filters(self, sa):
        r = sa.get(f"{API}/super/templates", params={"rating": 2}).json()
        assert all(t["rating"] == 2 for t in r["items"])
        r = sa.get(f"{API}/super/templates", params={"usage": "never"}).json()
        assert all(t["uses"] == 0 for t in r["items"])


# ---- feature flags / menu ----
class TestFlagsMenu:
    def test_menu_flag(self, sa, test_store):
        sid = test_store["id"]
        assert sa.get(f"{API}/stores/{sid}/menu").status_code == 403
        f = sa.get(f"{API}/stores/{sid}").json()["features"]
        sa.patch(f"{API}/stores/{sid}", json={"features": {**f, "menu_catalog": True}})
        assert sa.get(f"{API}/stores/{sid}/menu").status_code == 200
        assert "menu" in requests.get(f"{API}/public/stores/{test_store['slug']}").json()
        sa.patch(f"{API}/stores/{sid}", json={"features": {**f, "menu_catalog": False, "reviews": False}})
        assert "menu" not in requests.get(f"{API}/public/stores/{test_store['slug']}").json()
        r = requests.post(f"{API}/public/stores/{test_store['slug']}/suggestions", json={"rating": 5, "session_id": "pytest-x1"})
        assert r.status_code == 403

    def test_menu_crud(self, owner, demo_id):
        c = owner.post(f"{API}/stores/{demo_id}/menu/categories", json={"name": f"TEST_Cat {RUN}", "sort": 99})
        assert c.status_code == 200
        cid = c.json()["id"]
        i = owner.post(f"{API}/stores/{demo_id}/menu/items", json={"category_id": cid, "name": f"TEST_Item {RUN}", "price": 99,
                                                                  "image_url": "https://images.unsplash.com/photo-1509042239860-f550ce710b93"})
        assert i.status_code == 200
        iid = i.json()["id"]
        pub = requests.get(f"{API}/public/stores/{SLUG}").json()["menu"]
        assert iid in [x["id"] for x in pub["items"]]
        assert owner.post(f"{API}/stores/{demo_id}/menu/items", json={"name": "x", "image_url": "javascript:alert(1)"}).status_code == 422
        e = owner.patch(f"{API}/stores/{demo_id}/menu/items/{iid}", json={"category_id": cid, "name": f"TEST_Item2 {RUN}", "price": 50})
        assert e.json()["name"] == f"TEST_Item2 {RUN}"
        assert owner.delete(f"{API}/stores/{demo_id}/menu/items/{iid}").status_code == 200
        assert owner.delete(f"{API}/stores/{demo_id}/menu/categories/{cid}").status_code == 200


# ---- stamps ----
class TestStamps:
    def test_full_flow(self, owner, demo_id):
        cust = requests.Session()
        r = cust.post(f"{API}/auth/register", json={"email": f"test_cust_{RUN}@example.com", "password": "Test@12345", "name": "TEST Cust"})
        assert r.status_code == 200, r.text
        e = cust.post(f"{API}/public/stores/{SLUG}/stamps/enroll")
        assert e.status_code == 200 and e.json()["status"] == "pending"
        ov = owner.get(f"{API}/stores/{demo_id}/stamps").json()
        req = next(x for x in ov["requests"] if x["id"] == e.json()["id"])
        assert owner.post(f"{API}/stores/{demo_id}/stamps/requests/{req['id']}/approve").status_code == 200
        assert owner.post(f"{API}/stores/{demo_id}/stamps/requests/{req['id']}/approve").status_code == 409
        card = cust.get(f"{API}/public/stores/{SLUG}/stamps/me").json()["card"]
        assert card and card["target"] == 6
        key0 = f"k-{RUN}-0000"
        for n in range(6):
            r = owner.post(f"{API}/stores/{demo_id}/stamps/cards/{card['id']}/stamp", json={"idempotency_key": f"k-{RUN}-000{n}"})
            assert r.status_code == 200, r.text
        assert r.json()["status"] == "reward_ready"
        assert owner.post(f"{API}/stores/{demo_id}/stamps/cards/{card['id']}/stamp", json={"idempotency_key": key0}).status_code == 409
        assert cust.post(f"{API}/public/stores/{SLUG}/stamps/claim").status_code == 200
        r1 = owner.post(f"{API}/stores/{demo_id}/stamps/cards/{card['id']}/redeem", json={"idempotency_key": f"r-{RUN}-0001"})
        assert r1.status_code == 200 and r1.json()["status"] == "active" and r1.json()["stamps"] == 0
        r2 = owner.post(f"{API}/stores/{demo_id}/stamps/cards/{card['id']}/redeem", json={"idempotency_key": f"r-{RUN}-0002"})
        assert r2.status_code == 409


# ---- domains / media ----
class TestDomainsMedia:
    def test_domain_flow(self, sa, test_store):
        r = sa.post(f"{API}/super/domains", json={"store_id": test_store["id"], "hostname": f"test-{RUN}.example.com"})
        assert r.status_code == 200
        did = r.json()["id"]
        assert r.json()["verification_token"]
        v = sa.post(f"{API}/super/domains/{did}/verify")
        assert v.status_code == 200 and v.json()["status"] == "pending_dns"
        assert sa.get(f"{API}/super/domains").json()["cloudflare_configured"] is False
        assert sa.delete(f"{API}/super/domains/{did}").status_code == 200
        assert requests.get(f"{API}/public/resolve", params={"host": "unknown.example.org"}).status_code == 404

    def test_media_presign_503_without_r2(self, owner, demo_id):
        # Built-in storage is now configured; R2 presign still 503 without R2 creds (see test_media_upload.py)
        assert owner.get(f"{API}/media/status").json()["provider"] == "emergent"
        r = owner.post(f"{API}/media/presign", json={"store_id": demo_id, "kind": "logo", "content_type": "image/png",
                                                     "size": 1000, "width": 100, "height": 100})
        assert r.status_code == 503
