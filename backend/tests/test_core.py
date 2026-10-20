import os
import requests

API = os.environ.get("API_URL", "http://localhost:8001") + "/api"
SA = ("satasiyaprince9510@gmail.com", "Prince@123132")
OWNER = ("info@amperaa.com", "Prince@123123")


def login(email, pw):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return s


def test_roles_and_tenant_isolation():
    sa = login(*SA)
    owner = login(*OWNER)
    assert sa.get(f"{API}/super/dashboard").status_code == 200
    assert owner.get(f"{API}/super/dashboard").status_code == 403
    r = sa.post(f"{API}/super/stores", json={"name": "TEST Isolation Store", "slug": "test-isolation-store"})
    other = r.json()["id"] if r.status_code == 200 else sa.get(f"{API}/super/stores", params={"q": "test-isolation-store"}).json()["items"][0]["id"]
    try:
        assert owner.get(f"{API}/stores/{other}").status_code == 403
        assert owner.patch(f"{API}/stores/{other}", json={"name": "hacked"}).status_code == 403
        assert owner.get(f"{API}/stores/{other}/analytics").status_code == 403
    finally:
        sa.patch(f"{API}/stores/{other}", json={"status": "suspended"})


def test_suggestions_match_rating():
    for rating in range(1, 6):
        r = requests.post(f"{API}/public/stores/amperaa-demo/suggestions", json={"rating": rating, "session_id": "pytest-session"})
        assert r.status_code == 200
        assert all(i["rating"] == rating for i in r.json()["items"])
        assert len(r.json()["items"]) <= 3


def test_owner_cannot_change_super_fields():
    owner = login(*OWNER)
    sid = owner.get(f"{API}/auth/me").json()["stores"][0]["id"]
    assert owner.patch(f"{API}/stores/{sid}", json={"features": {"reviews": False}}).status_code == 403


def test_unauthenticated_blocked():
    assert requests.get(f"{API}/super/stores").status_code == 401
    assert requests.get(f"{API}/auth/me").status_code == 401
