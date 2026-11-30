"""Clinic migration checks use no network or database connections."""
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from bson import ObjectId

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "migrations"))
import add_clinic as clinic


class ClinicMigrationTests(unittest.TestCase):
    def setUp(self):
        self.admin = {"_id": ObjectId(), "password_hash": "preserved-admin-hash"}
        self.values = {"MONGO_URL": "mongodb://fixture.invalid:27017", "DB_NAME": "fixture"}
        self.fingerprint = clinic.target_fingerprint(self.values)
        self.plan = clinic.build_plan(self.admin, self.fingerprint)

    def test_homepage_is_populated_without_reviews_prices_or_patient_intake(self):
        self.assertTrue(clinic.validate(self.plan))
        clinic.verify_models(self.plan)
        data = self.plan["collections"]
        self.assertEqual(len(data["catalogs"]), 3)
        self.assertEqual(len({c["slug"] for c in data["catalogs"]}), 3)
        self.assertEqual(len(data["menu_items"]), 8)
        self.assertTrue(all(i["featured"] and i["image_url"] for i in data["menu_items"]))
        self.assertEqual(len(data["stores"][0]["gallery"]), 3)
        self.assertNotIn("users", data)
        self.assertNotIn("review_templates", data)
        self.assertNotIn("gbp_reviews", data)
        self.assertTrue(all(q["code"].isupper() for q in data["qr_links"]))

    def test_cross_store_reference_and_review_insertion_are_rejected(self):
        self.plan["collections"]["menu_items"][0]["store_id"] = ObjectId()
        with self.assertRaisesRegex(ValueError, "Cross-store"):
            clinic.validate(self.plan)
        self.plan = clinic.build_plan(self.admin, self.fingerprint)
        self.plan["collections"]["gbp_reviews"] = []
        with self.assertRaisesRegex(ValueError, "Only this additive"):
            clinic.validate(self.plan)

    def test_wrong_target_performs_no_database_operations(self):
        database = Mock()
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            clinic.apply(database, self.values, self.plan, "wrong")
        self.assertEqual(database.mock_calls, [])

    def test_missing_catalog_slug_is_rejected_before_database_access(self):
        self.plan["collections"]["catalogs"][1].pop("slug")
        database = Mock()
        with self.assertRaisesRegex(ValueError, "Catalog slugs"):
            clinic.apply(database, self.values, self.plan, self.fingerprint)
        self.assertEqual(database.mock_calls, [])

    def test_retry_is_noop_before_backup_or_insert(self):
        database = Mock()
        database.migration_runs.find_one.return_value = {"store_code": 1004}
        with patch.object(clinic, "configured_admin", return_value=self.admin), patch.object(clinic, "verify_assets"), patch.object(clinic, "verify_models"), patch.object(clinic, "backup") as backup:
            result = clinic.apply(database, self.values, self.plan, self.fingerprint)
        self.assertTrue(result["already_applied"])
        backup.assert_not_called()
        database.stores.find_one.assert_not_called()

    def test_existing_slug_is_not_overwritten(self):
        database = Mock()
        database.migration_runs.find_one.return_value = None
        database.stores.find_one.return_value = {"_id": ObjectId()}
        with patch.object(clinic, "configured_admin", return_value=self.admin), patch.object(clinic, "verify_assets"), patch.object(clinic, "verify_models"), patch.object(clinic, "backup") as backup:
            with self.assertRaisesRegex(ValueError, "will not be overwritten"):
                clinic.apply(database, self.values, self.plan, self.fingerprint)
        backup.assert_not_called()
        database.stores.update_one.assert_not_called()

    def test_new_store_and_children_are_inserted_in_one_transaction(self):
        database = Mock()
        database.migration_runs.find_one.return_value = None
        database.stores.find_one.return_value = None
        database.stores.find.return_value = [{"store_code": 1001}, {"store_code": 1002}, {"store_code": 1003}]
        session = Mock()
        context = database.client.start_session.return_value
        context.__enter__ = Mock(return_value=session)
        context.__exit__ = Mock(return_value=False)
        session.with_transaction.side_effect = lambda callback: callback(session)
        collections = {name: Mock() for name in clinic.ALLOWED}
        database.__getitem__ = Mock(side_effect=collections.__getitem__)
        before = copy.deepcopy(self.admin)
        with patch.object(clinic, "configured_admin", return_value=self.admin), patch.object(clinic, "verify_assets"), patch.object(clinic, "verify_models"), patch.object(clinic, "backup", return_value=Path("protected-backup")):
            result = clinic.apply(database, self.values, self.plan, self.fingerprint)
        self.assertEqual(result["store_code"], 1004)
        self.assertEqual(result["reviews_added"], 0)
        for collection in collections.values():
            collection.insert_many.assert_called_once()
            self.assertIs(collection.insert_many.call_args.kwargs["session"], session)
            collection.delete_many.assert_not_called()
        self.assertEqual(self.admin, before)
