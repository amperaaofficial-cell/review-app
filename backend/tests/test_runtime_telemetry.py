"""Requests must work with the pinned framework and telemetry dependencies."""
import unittest
from fastapi import FastAPI
from fastapi.testclient import TestClient


class RuntimeTelemetryTests(unittest.TestCase):
    def test_default_app_handles_requests_and_validation(self):
        # Default apps are also used by isolated router tests. An incompatible
        # telemetry API must not turn health or validation responses into 500s.
        app = FastAPI()

        @app.get('/health')
        async def health():
            return {'ok': True}

        @app.get('/items/{item_id}')
        async def item(item_id: int):
            return {'id': item_id}

        with TestClient(app) as client:
            self.assertEqual(client.get('/health').json(), {'ok': True})
            self.assertEqual(client.get('/items/invalid').status_code, 422)
