# Media upload (Emergent built-in object storage) - upload/validation/serve/delete/status
import io
import os
import uuid
import pytest
import requests
from PIL import Image

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
SA = ("satasiyaprince9510@gmail.com", "Prince@123132")
OWNER = ("info@amperaa.com", "Prince@123123")
RUN = uuid.uuid4().hex[:6]


def login(email, pw):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return s


def png(w=800, h=600, color=(200, 30, 60)):
    b = io.BytesIO()
    Image.new("RGB", (w, h), color).save(b, "PNG")
    return b.getvalue()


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
def other_store(sa):
    r = sa.post(f"{API}/super/stores", json={"name": f"TEST_Media {RUN}", "slug": f"test-media-{RUN}",
                                              "primary_color": "#E11D48", "google_review_url": "https://example.com/r"})
    assert r.status_code == 200, r.text
    s = r.json()
    yield s
    sa.patch(f"{API}/stores/{s['id']}", json={"status": "suspended"})


def up(sess, store_id, kind, data, name="t.png", ctype="image/png"):
    return sess.post(f"{API}/media/upload", data={"store_id": store_id, "kind": kind},
                     files={"file": (name, data, ctype)}, timeout=120)


class TestMediaStatus:
    def test_status_emergent(self, owner):
        d = owner.get(f"{API}/media/status").json()
        assert d["configured"] is True and d["provider"] == "emergent"
        assert d["max_bytes"] == 5 * 1024 * 1024

    def test_status_unauth(self):
        assert requests.get(f"{API}/media/status").status_code == 401

    def test_super_settings_provider(self, sa):
        r = sa.get(f"{API}/super/settings")
        assert r.status_code == 200
        assert r.json().get("storage_provider") == "emergent"


class TestMediaUpload:
    def test_upload_logo_serve_delete(self, owner, demo_id):
        r = up(owner, demo_id, "logo", png(1200, 900))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["url"].startswith(f"/api/media/file/amperaa-review/stores/{demo_id}/logo/")
        assert d["url"].endswith("-full.webp") and d["thumb_url"].endswith("-thumb.webp")
        assert d["content_type"] == "image/webp" and max(d["width"], d["height"]) == 512
        assert "_id" not in d
        f = requests.get(f"{BASE_URL}{d['url']}")
        assert f.status_code == 200
        assert f.headers["content-type"] == "image/webp"
        # Backend sets 'public, max-age=31536000, immutable' but preview ingress rewrites to no-store
        print("Cache-Control via ingress:", f.headers.get("cache-control"))
        im = Image.open(io.BytesIO(f.content))
        assert im.format == "WEBP" and max(im.size) == 512
        t = requests.get(f"{BASE_URL}{d['thumb_url']}")
        assert t.status_code == 200 and max(Image.open(io.BytesIO(t.content)).size) == 400
        lst = owner.get(f"{API}/media/store/{demo_id}").json()
        assert any(m["id"] == d["id"] for m in lst)
        assert owner.delete(f"{API}/media/{d['id']}").status_code == 200
        assert requests.get(f"{BASE_URL}{d['url']}").status_code == 404
        assert requests.get(f"{BASE_URL}{d['thumb_url']}").status_code == 404
        assert not any(m["id"] == d["id"] for m in owner.get(f"{API}/media/store/{demo_id}").json())

    def test_menu_full_1600(self, owner, demo_id):
        r = up(owner, demo_id, "menu", png(3000, 1500))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["width"] == 1600 and d["height"] == 800
        owner.delete(f"{API}/media/{d['id']}")

    def test_reject_non_image(self, owner, demo_id):
        r = up(owner, demo_id, "logo", b"hello not an image", "x.txt", "text/plain")
        assert r.status_code == 422

    def test_reject_gif(self, owner, demo_id):
        b = io.BytesIO()
        Image.new("RGB", (100, 100)).save(b, "GIF")
        assert up(owner, demo_id, "logo", b.getvalue(), "x.gif", "image/gif").status_code == 422

    def test_reject_too_small(self, owner, demo_id):
        assert up(owner, demo_id, "logo", png(10, 10)).status_code == 422

    def test_reject_bad_kind(self, owner, demo_id):
        assert up(owner, demo_id, "evil", png(100, 100)).status_code == 422

    def test_reject_over_5mb(self, owner, demo_id):
        big = png(100, 100) + os.urandom(5 * 1024 * 1024 + 10)
        assert up(owner, demo_id, "logo", big).status_code == 413

    def test_cross_store_403(self, owner, other_store):
        assert up(owner, other_store["id"], "logo", png(100, 100)).status_code == 403

    def test_cross_store_delete_403(self, sa, owner, other_store):
        r = up(sa, other_store["id"], "logo", png(100, 100))
        assert r.status_code == 200, r.text
        mid = r.json()["id"]
        assert owner.delete(f"{API}/media/{mid}").status_code == 403
        assert sa.delete(f"{API}/media/{mid}").status_code == 200

    def test_unauth_401(self, demo_id):
        r = requests.post(f"{API}/media/upload", data={"store_id": demo_id, "kind": "logo"},
                          files={"file": ("t.png", png(100, 100), "image/png")})
        assert r.status_code == 401

    def test_serve_unknown_404(self):
        assert requests.get(f"{API}/media/file/amperaa-review/stores/x/logo/nope-full.webp").status_code == 404
