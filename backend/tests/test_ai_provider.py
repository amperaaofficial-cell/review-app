"""Direct AI provider behavior with all network requests mocked."""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
import httpx
from fastapi import HTTPException
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ai_provider as ai


class DirectAiTests(unittest.IsolatedAsyncioTestCase):
    async def test_missing_key_disables_ai_without_network_requests(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "", "AI_MODEL": "test-model"}):
            self.assertFalse(ai.ai_configured())
            with self.assertRaises(HTTPException) as error:
                await ai.generate_text("system", "prompt")
            self.assertEqual(error.exception.status_code, 503)

    async def test_direct_request_bounds_output_and_disables_response_storage(self):
        requests = []
        def handler(request):
            import json
            requests.append(request)
            body = json.loads(request.content)
            self.assertEqual(body["max_output_tokens"], 80)
            self.assertFalse(body["store"])
            self.assertEqual(body["instructions"], "system")
            return httpx.Response(200, json={"output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "Draft response"}]}]})
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-key", "AI_MODEL": "test-model"}), patch.object(ai.httpx, "AsyncClient", return_value=client):
            self.assertEqual(await ai.generate_text("system", "prompt", 80), "Draft response")
        self.assertEqual(str(requests[0].url), "https://api.openai.com/v1/responses")
        self.assertEqual(requests[0].headers["Authorization"], "Bearer test-key")

    async def test_provider_errors_do_not_expose_remote_error_details(self):
        for response in [httpx.Response(401, json={"error": "private provider details"}), httpx.Response(200, json={"output": []})]:
            client = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: response))
            with patch.dict(os.environ, {"OPENAI_API_KEY": "test-key", "AI_MODEL": "test-model"}), patch.object(ai.httpx, "AsyncClient", return_value=client):
                with self.assertRaises(HTTPException) as error:
                    await ai.generate_text("system", "prompt")
                self.assertEqual(error.exception.status_code, 502)
                self.assertNotIn("private", error.exception.detail)
