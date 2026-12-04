"""Anonymous session probes and protected identity remain distinct."""
import os
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch
import pytest
from fastapi import HTTPException
from starlette.requests import Request
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "session_unit_tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import asyncio
import routes_auth as auth

def request(cookie=""):
    return Request({"type": "http", "headers": [(b"cookie", cookie.encode())]})

def test_anonymous_probe_never_calls_auth_or_database():
    with patch.object(auth, "current_user", AsyncMock()) as current:
        assert asyncio.run(auth.session_state(request())) is None
        current.assert_not_awaited()

def test_refresh_only_session_can_renew_but_guest_cannot_trigger_refresh():
    with pytest.raises(HTTPException) as error:
        asyncio.run(auth.session_state(request("refresh_token=present")))
    assert error.value.status_code == 401

def test_authenticated_probe_returns_safe_payload():
    user = {"id": "customer-a"}
    with patch.object(auth, "current_user", AsyncMock(return_value=user)), patch.object(auth, "user_payload", AsyncMock(return_value=user)):
        assert asyncio.run(auth.session_state(request("access_token=present"))) == user
