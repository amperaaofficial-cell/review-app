# Manual seed-safety helper: python seed_safety_check.py ids|change|login_temp|restore
import os
import sys
import requests
from creds import SA, OWNER

API = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") + "/api"
TEMP = "TempPw#98765x"


def login(e, p):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": e, "password": p})
    return s, r


step = sys.argv[1]
if step == "ids":
    for c in (SA, OWNER):
        s, r = login(*c)
        print(c[0], r.status_code, s.get(f"{API}/auth/me").json().get("id") if r.ok else r.text)
elif step == "change":
    s, r = login(*OWNER)
    print("login", r.status_code)
    print("change", s.post(f"{API}/auth/change-password", json={"current_password": OWNER[1], "new_password": TEMP}).status_code)
elif step == "login_temp":
    print("temp", login(OWNER[0], TEMP)[1].status_code, "orig", login(*OWNER)[1].status_code)
elif step == "restore":
    s, r = login(OWNER[0], TEMP)
    print("temp login", r.status_code)
    print("restore", s.post(f"{API}/auth/change-password", json={"current_password": TEMP, "new_password": OWNER[1]}).status_code)
    print("orig login", login(*OWNER)[1].status_code)
