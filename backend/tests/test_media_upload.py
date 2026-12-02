"""Isolated R2 media tests; no live uploads or application data changes."""
import io
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "unused_media_unit_tests")
from bson import ObjectId
from fastapi import HTTPException
from PIL import Image
import routes_media as media

R2 = {"R2_ACCOUNT_ID": "test-account", "R2_ACCESS_KEY_ID": "test-access", "R2_SECRET_ACCESS_KEY": "test-secret",
      "R2_BUCKET": "test-bucket", "R2_PUBLIC_URL": "https://media.example.test"}


def png(width=800, height=600):
    output = io.BytesIO()
    Image.new("RGB", (width, height), "orange").save(output, "PNG")
    return output.getvalue()


class R2MediaTests(unittest.IsolatedAsyncioTestCase):
    async def test_status_requires_complete_r2_configuration(self):
        with patch.dict(os.environ, R2):
            self.assertEqual((await media.status({}))["provider"], "r2")
        with patch.dict(os.environ, {**R2, "R2_PUBLIC_URL": ""}):
            self.assertIsNone(media.provider())
            self.assertFalse((await media.status({}))["configured"])
            with self.assertRaises(HTTPException) as error:
                await media.save_image({"_id": ObjectId()}, {"_id": ObjectId()}, png(), "logo")
            self.assertEqual(error.exception.status_code, 503)

    async def test_upload_saves_full_and_thumbnail_to_r2(self):
        collection = SimpleNamespace(insert_one=AsyncMock(return_value=SimpleNamespace(inserted_id=ObjectId())))
        client = MagicMock()
        store, user = {"_id": ObjectId()}, {"_id": ObjectId()}
        with patch.dict(os.environ, R2), patch.object(media, "s3", return_value=client), patch.object(media, "db", SimpleNamespace(media=collection)):
            doc = await media.save_image(store, user, png(1200, 900), "logo", "brand.png")
        self.assertEqual(doc["provider"], "r2")
        self.assertEqual((doc["width"], doc["height"]), (512, 384))
        self.assertTrue(doc["url"].startswith("https://media.example.test/stores/"))
        self.assertEqual(client.put_object.call_count, 2)
        for call in client.put_object.call_args_list:
            self.assertEqual(call.kwargs["ContentType"], "image/webp")
            self.assertEqual(Image.open(io.BytesIO(call.kwargs["Body"])).format, "WEBP")
        collection.insert_one.assert_awaited_once()

    async def test_image_validation_and_limits(self):
        with patch.dict(os.environ, R2):
            for raw, status in [(b"not an image", 422), (png(10, 10), 422), (b"x" * (media.MAX_BYTES+1), 413)]:
                with self.assertRaises(HTTPException) as error:
                    await media.save_image({"_id": ObjectId()}, {"_id": ObjectId()}, raw, "logo")
                self.assertEqual(error.exception.status_code, status)

    async def test_failed_thumbnail_upload_removes_only_the_new_full_object(self):
        client = MagicMock()
        client.put_object.side_effect = [None, RuntimeError("storage unavailable")]
        with patch.dict(os.environ, R2), patch.object(media, "s3", return_value=client):
            with self.assertRaises(HTTPException) as error:
                media._put_images(ObjectId(), "logo", b"full", b"thumb")
        self.assertEqual(error.exception.status_code, 503)
        client.delete_object.assert_called_once()
        self.assertTrue(client.delete_object.call_args.kwargs["Key"].endswith("-full.webp"))

    async def test_customer_feedback_upload_uses_r2_image_pipeline(self):
        import routes_v3_public as public
        store, user = {"_id": ObjectId(), "features": {"feedback": True}}, {"_id": ObjectId()}
        file = SimpleNamespace(read=AsyncMock(return_value=png()), filename="feedback.png")
        save = AsyncMock(return_value={"url": "https://media.example.test/feedback.webp"})
        with patch.object(public, "live_store", AsyncMock(return_value=store)), patch.object(public, "rate_limit", AsyncMock()), patch.object(media, "save_image", save):
            result = await public.customer_upload("store", SimpleNamespace(), file, user)
        self.assertEqual(result["url"], "https://media.example.test/feedback.webp")
        self.assertEqual(save.call_args.args[3], "feedback")
