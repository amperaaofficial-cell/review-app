"""Offline validation of the clinic-only feature migration."""
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "migrations"))
import enable_clinic_engagement as migration


class ClinicEngagementTests(unittest.TestCase):
    def test_feature_patch_preserves_other_modules_and_homepage_sections(self):
        store = {"slug": migration.SLUG, "industry": "medical-clinic", "home_sections": [
            {"key": "featured", "visible": True}, {"key": "gallery", "visible": True},
            {"key": "review_cta", "visible": False}]}
        before = copy.deepcopy(store)
        patch = migration.changes(store)
        self.assertEqual(store, before)
        self.assertTrue(patch["features.reviews"])
        self.assertTrue(patch["features.customer_auth"])
        self.assertTrue(patch["features.bookings"])
        self.assertNotIn("features.ordering", patch)
        self.assertEqual(len([s for s in patch["home_sections"] if s["key"] == "review_cta"]), 1)
        self.assertIn({"key": "gallery", "visible": True}, patch["home_sections"])
        self.assertIn({"key": "booking", "visible": True}, patch["home_sections"])

    def test_other_stores_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "Only the requested clinic"):
            migration.changes({"slug": "amperaa", "industry": "technology"})

    def test_wrong_target_performs_no_database_operations(self):
        database = Mock()
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            migration.apply(database, {"MONGO_URL": "mongodb://fixture.invalid", "DB_NAME": "fixture"}, "wrong")
        self.assertEqual(database.mock_calls, [])
