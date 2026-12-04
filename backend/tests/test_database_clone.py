"""Copy-only migration tests. Integration requires TWO explicitly owned replicas."""
import importlib.util
import os
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pytest
from bson import Binary, Decimal128, Int64, ObjectId
from bson.codec_options import CodecOptions
from bson.raw_bson import RawBSONDocument
from pymongo import MongoClient
from pymongo.monitoring import CommandListener

spec = importlib.util.spec_from_file_location("database_clone", Path(__file__).resolve().parents[1] / "migrations/clone_database.py")
clone = importlib.util.module_from_spec(spec)
spec.loader.exec_module(clone)


def test_endpoint_identity_ignores_credentials_and_rejects_non_mongo_urls():
    assert clone.endpoint("mongodb+srv://first:secret@new.example.com/") == clone.endpoint("mongodb+srv://other:secret@new.example.com/")
    with pytest.raises(clone.CopyError): clone.endpoint("https://app.vercel.app")


def test_destination_configuration_cannot_select_production(tmp_path):
    path = tmp_path / "private.env"
    path.write_text("DESTINATION_MONGO_URL=mongodb://fixture.invalid/amperaa_production")
    with pytest.raises(clone.CopyError): clone.destination_config(path)
    path.write_text("DESTINATION_MONGO_URL=mongodb://fixture.invalid/")
    assert clone.destination_config(path).endswith("/")


def test_private_snapshot_encryption_requires_local_account():
    value = b"Synthetic private document content, never stored as plaintext"
    if os.name == "nt":
        protected = clone.protect(value)
        assert value not in protected
        assert clone.protect(protected, decrypt=True) == value
    else:
        with pytest.raises(clone.CopyError): clone.protect(value)


class Audit(CommandListener):
    def __init__(self): self.commands = []
    def started(self, event): self.commands.append(event.command_name)
    def succeeded(self, event): pass
    def failed(self, event): pass


@pytest.fixture
def replica_pair(tmp_path):
    source_uri = os.environ.get("CLONE_SOURCE_TEST_URI")
    destination_uri = os.environ.get("CLONE_DESTINATION_TEST_URI")
    if not source_uri or not destination_uri:
        pytest.skip("Dedicated copy-migration replica pair required; never use application databases")
    if os.name != "nt":
        pytest.skip("Operator snapshot encryption uses Windows DPAPI")
    source, destination = MongoClient(source_uri), MongoClient(destination_uri)
    assert source.admin.command("hello")["setName"].startswith("clone_source_tests_")
    assert destination.admin.command("hello")["setName"].startswith("clone_destination_tests_")
    assert clone.TARGET_DB not in destination.list_database_names()
    name = "clone_source_" + uuid4().hex
    database = source[name]
    from datetime import datetime, timezone
    database.create_collection("customers", validator={"score": {"$type": "int"}})
    database.customers.insert_many([
        {"_id": ObjectId(), "email": "synthetic-one@example.com", "score": 1, "private": "private-fixture-content", "amount": Decimal128("12.30"), "large": Int64(2**48), "binary": Binary(b"test\x00bytes"), "expires_at": datetime(2020, 1, 1, tzinfo=timezone.utc)},
        {"_id": ObjectId(), "email": "synthetic-two@example.com", "score": "legacy-invalid-value", "nested": {"values": [None, True, 3.5]}}
    ], bypass_document_validation=True)
    database.customers.create_index("email", unique=True)
    database.customers.create_index("expires_at", expireAfterSeconds=0)
    database.create_collection("empty")
    database.z_last.insert_one({"_id": "original", "value": "before-snapshot"})
    with patch.object(clone, "ROOT", tmp_path):
        try:
            yield source_uri, destination_uri, database, destination[clone.TARGET_DB], tmp_path / ".local-backups/snapshot"
        finally:
            assert source.admin.command("hello")["setName"].startswith("clone_source_tests_")
            assert destination.admin.command("hello")["setName"].startswith("clone_destination_tests_")
            source.drop_database(name)
            destination.drop_database(clone.TARGET_DB)
            source.close()
            destination.close()


def exported(pair):
    source_uri, destination_uri, source, destination, directory = pair
    manifest = clone.export_snapshot(source_uri, source.name, directory, search=False)
    return manifest, clone.fingerprint(destination_uri, clone.TARGET_DB)


def test_full_bson_copy_preserves_types_invalid_legacy_values_empty_collections_and_indexes(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    manifest, target = exported(replica_pair)
    report = clone.restore_snapshot(destination_uri, directory, target)
    assert report["verified"] and report["documents"] == 3 and report["collections"] == 3
    assert len(report["ttl_indexes_deferred"]) == 1
    assert "expires_at_1" not in destination.customers.index_information()
    assert destination.customers.index_information()["email_1"]["unique"]
    assert destination.empty.count_documents({}) == 0
    assert clone.verify_snapshot(destination, manifest)
    assert b"private-fixture-content" not in b"".join(p.read_bytes() for p in directory.glob("*.dpapi"))
    assert clone.restore_snapshot(destination_uri, directory, target, resume=True)["documents"] == 3


def test_nonempty_destination_and_source_alias_are_never_overwritten(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    manifest, target = exported(replica_pair)
    destination.keep.insert_one({"_id": "preserve", "value": "existing"})
    with pytest.raises(clone.CopyError, match="not empty"):
        clone.restore_snapshot(destination_uri, directory, target)
    assert destination.keep.find_one({"_id": "preserve"})["value"] == "existing"
    with pytest.raises(clone.CopyError, match="different cluster"):
        clone.restore_snapshot(source_uri, directory, clone.fingerprint(source_uri, clone.TARGET_DB))


def test_same_replica_alias_and_wrong_confirmation_cannot_receive_writes(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    manifest, target = exported(replica_pair)
    alias = source_uri.replace("127.0.0.1", "localhost")
    with pytest.raises(clone.CopyError, match="same replica set"):
        clone.restore_snapshot(alias, directory, clone.fingerprint(alias, clone.TARGET_DB))
    with patch.object(clone, "connect") as connect:
        with pytest.raises(clone.CopyError, match="fingerprint"):
            clone.restore_snapshot(destination_uri, directory, "incorrect")
        connect.assert_not_called()
    assert not destination.list_collection_names()


def test_all_snapshot_files_are_validated_before_any_destination_write(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    manifest, target = exported(replica_pair)
    manifest["collections"][-1]["sha256"] = "incorrect"
    clone.write_private(directory / "manifest.dpapi", manifest)
    with patch.object(clone, "connect") as connect:
        with pytest.raises(clone.CopyError, match="checksum"):
            clone.restore_snapshot(destination_uri, directory, target)
        connect.assert_not_called()
    assert not destination.list_collection_names()


def test_conflicting_resume_preserves_destination_and_snapshot_checksums_detect_corruption(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    manifest, target = exported(replica_pair)
    clone.restore_snapshot(destination_uri, directory, target)
    destination.z_last.update_one({"_id": "original"}, {"$set": {"value": "operator-change"}})
    with pytest.raises(clone.CopyError, match="conflicts"):
        clone.restore_snapshot(destination_uri, directory, target, resume=True)
    assert destination.z_last.find_one({"_id": "original"})["value"] == "operator-change"
    entry = manifest["collections"][0]
    bad = {**entry, "sha256": "wrong-hash"}
    with pytest.raises(clone.CopyError, match="checksum"):
        clone.load_documents(directory, bad)


def test_export_uses_no_source_writes_and_holds_one_snapshot_during_live_changes(replica_pair):
    source_uri, destination_uri, source, destination, directory = replica_pair
    commands = Audit()
    changed = []
    class ChangeDuringRead(CommandListener):
        def started(self, event): pass
        def failed(self, event): pass
        def succeeded(self, event):
            if event.command_name == "find" and not changed:
                changed.append(True)
                # Separate test writer simulates normal production activity.
                source.z_last.insert_one({"_id": "late", "value": "after-snapshot"})
    def audited_connect(uri, listener=None):
        return MongoClient(uri, event_listeners=[commands, ChangeDuringRead(), *([listener] if listener else [])])
    with patch.object(clone, "connect", side_effect=audited_connect):
        manifest = clone.export_snapshot(source_uri, source.name, directory, search=False)
    assert not {"insert", "update", "delete", "drop", "create", "createIndexes", "collMod", "renameCollection"} & set(commands.commands)
    last = next(entry for entry in manifest["collections"] if entry["name"] == "z_last")
    assert last["count"] == 1
    assert source.z_last.count_documents({}) == 2
