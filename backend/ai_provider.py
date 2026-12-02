"""Optional direct AI access; customer drafts never require a platform proxy."""
import os

import httpx
from fastapi import HTTPException


def ai_configured():
    return bool(os.environ.get("OPENAI_API_KEY", "").strip() and os.environ.get("AI_MODEL", "").strip())


async def generate_text(system, prompt, max_tokens=350):
    if not ai_configured():
        raise HTTPException(503, "AI is not configured")
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post("https://api.openai.com/v1/responses",
                headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
                json={"model": os.environ["AI_MODEL"], "instructions": system, "input": prompt,
                      "max_output_tokens": max_tokens, "store": False})
            response.raise_for_status()
            payload = response.json()
        text = "\n".join(part.get("text", "") for item in payload.get("output", [])
                         if item.get("type") == "message" and item.get("role") == "assistant"
                         for part in item.get("content", []) if part.get("type") == "output_text").strip()
        if not text:
            raise ValueError("No text response")
        return text
    except (httpx.HTTPError, ValueError, TypeError, AttributeError):
        raise HTTPException(502, "AI writing help is temporarily unavailable") from None
