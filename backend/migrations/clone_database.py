"""Copy-only production snapshot -> a different cluster's amperaa_staging.

No source writes, deletes, resets, updates or runtime migrations. BSON snapshots
are encrypted with Windows DPAPI. Restore requires an empty destination, or an
explicit resume of this tool's own locally recorded attempt. TTL indexes stay
deferred so expired documents are not lost during or after the exact-copy check.
"""
import argparse
import ctypes
from datetime import datetime, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit
from uuid import uuid4

from bson import BSON, decode_all, json_util
from bson.codec_options import CodecOptions
from bson.raw_bson import RawBSONDocument
from dotenv import dotenv_values
from pymongo import IndexModel, MongoClient, ReadPreference
from pymongo.errors import PyMongoError
from pymongo.monitoring import CommandListener

ROOT = Path(__file__).resolve().parents[2]
RAW = CodecOptions(document_class=RawBSONDocument)
TARGET_DB = "amperaa_staging"
MAX_COLLECTION_BYTES = 128 * 1024 * 1024


class CopyError(Exception):
    """Safe message: never wrap remote exception text or document contents."""


def protect(data, decrypt=False):
    if os.name != "nt":
        raise CopyError("Private snapshots require Windows DPAPI and the same Windows user")
    class Blob(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    destination = Blob()
    function = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(Blob)]
    function.restype = ctypes.c_int
    if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(destination)):
        raise CopyError("Private snapshot encryption/decryption failed")
    try:
        return ctypes.string_at(destination.data, destination.length)
    finally:
        free = ctypes.windll.kernel32.LocalFree
        free.argtypes = [ctypes.c_void_p]
        free.restype = ctypes.c_void_p
        free(ctypes.cast(destination.data, ctypes.c_void_p))


def write_private(path, value):
    path.write_bytes(protect(gzip.compress(BSON.encode(value))))


def read_private(path):
    return BSON(gzip.decompress(protect(path.read_bytes(), decrypt=True))).decode()


def endpoint(uri):
    try:
        value = urlsplit(uri)
        if value.scheme not in ("mongodb", "mongodb+srv") or not value.netloc:
            raise ValueError()
        return value.scheme + "://" + value.netloc.rsplit("@", 1)[-1].lower()
    except ValueError:
        raise CopyError("A valid private MongoDB connection URI is required") from None


def fingerprint(uri, name):
    return hashlib.sha256((endpoint(uri) + "/" + name).encode()).hexdigest()[:20]


def source_config(path):
    values = dotenv_values(path)
    uri, name = values.get("MONGO_URL"), values.get("DB_NAME")
    if not uri or not name or name in ("admin", "config", "local"):
        raise CopyError("Source file must define MONGO_URL and the application DB_NAME")
    endpoint(uri)
    return uri, name


def destination_config(path):
    values = dotenv_values(path)
    uri = values.get("DESTINATION_MONGO_URL")
    if not uri:
        raise CopyError("Save DESTINATION_MONGO_URL in the private destination file first")
    endpoint(uri)
    if urlsplit(uri).path not in ("", "/", "/" + TARGET_DB):
        raise CopyError("Destination URI must select amperaa_staging or have no database path")
    return uri


def connect(uri, listener=None):
    return MongoClient(uri, appname="amperaa-copy-only", serverSelectionTimeoutMS=10000,
                       connectTimeoutMS=10000, socketTimeoutMS=60000,
                       maxPoolSize=3, event_listeners=[listener] if listener else [])


class SnapshotTime(CommandListener):
    def __init__(self): self.value = None
    def started(self, event): pass
    def failed(self, event): pass
    def succeeded(self, event):
        timestamp = event.reply.get("atClusterTime") or event.reply.get("cursor", {}).get("atClusterTime")
        if timestamp and self.value is None:
            self.value = timestamp


def canonical(value):
    return json_util.dumps(value, json_options=json_util.CANONICAL_JSON_OPTIONS, sort_keys=True)


def index_definition(index):
    return {"keys": list(index["key"].items()), "options": {k: v for k, v in index.items() if k not in ("key", "v", "ns")}}


def catalog(database, search=True):
    result = []
    for item in sorted(database.list_collections(), key=lambda entry: entry["name"]):
        if item["type"] != "collection" or item["name"].startswith("system."):
            raise CopyError("Unsupported collection/view type; no namespace will be silently omitted")
        options = item.get("options", {})
        if options.get("capped") or any(k in options for k in ("timeseries", "encryptedFields", "clusteredIndex")):
            raise CopyError("Special collection options require a dedicated migration; no data was skipped")
        collection = database[item["name"]]
        indexes = [index_definition(index) for index in collection.list_indexes()]
        indexes.sort(key=lambda index: index["options"]["name"])
        if any(direction not in (1, -1) for index in indexes for _, direction in index["keys"]):
            raise CopyError("Special index type needs dedicated restore handling; no data was skipped")
        search_indexes = list(collection.list_search_indexes()) if search else []
        if search_indexes:
            raise CopyError("Atlas Search definitions require a dedicated restore; no data was skipped")
        result.append({"name": item["name"], "options": options, "indexes": indexes,
                       "uuid": item.get("info", {}).get("uuid")})
    return result


def snapshot_directory(path):
    path = Path(path).resolve()
    if not path.is_relative_to((ROOT / ".local-backups").resolve()):
        raise CopyError("Private snapshots must stay under the ignored .local-backups directory")
    return path


def export_snapshot(uri, name, output, search=True):
    output = snapshot_directory(output)
    if output.exists():
        raise CopyError("Snapshot output already exists; use a new private directory")
    output.mkdir(parents=True)
    watch = SnapshotTime()
    with connect(uri, watch) as client:
        database = client[name]
        topology = client.admin.command("hello")
        before = catalog(database, search=search)
        if not before:
            raise CopyError("Source database has no collections; check source configuration")
        manifest = {"version": 1, "id": uuid4().hex, "source_db": name,
                    "source_endpoint": endpoint(uri), "source_fingerprint": fingerprint(uri, name),
                    "source_replica_set": topology.get("setName"), "atlas_search_checked": search, "collections": []}
        with client.start_session(snapshot=True) as session:
            for number, entry in enumerate(before):
                collection = database.get_collection(entry["name"], codec_options=RAW,
                                                     read_preference=ReadPreference.PRIMARY)
                data, count = bytearray(), 0
                with collection.find({}, session=session, batch_size=500).sort("_id", 1) as cursor:
                    for document in cursor:
                        data.extend(document.raw)
                        count += 1
                        if len(data) > MAX_COLLECTION_BYTES:
                            raise CopyError("Collection exceeds the tested private snapshot memory budget")
                # An independent count on the SAME snapshot detects missing cursor rows.
                if collection.count_documents({}, session=session) != count:
                    raise CopyError("Source snapshot count changed unexpectedly; export aborted")
                filename = f"{number:04d}.bson.dpapi"
                (output / filename).write_bytes(protect(gzip.compress(bytes(data))))
                manifest["collections"].append({**entry, "file": filename, "count": count,
                    "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        if watch.value is None:
            raise CopyError("A consistent source snapshot timestamp could not be established")
        if canonical(catalog(database, search=search)) != canonical(before):
            raise CopyError("Source collection/index catalog changed during export; take a new snapshot")
        manifest["snapshot_at"] = watch.value
        manifest["snapshot_utc"] = datetime.fromtimestamp(watch.value.time, timezone.utc).isoformat()
        write_private(output / "manifest.dpapi", manifest)
    return manifest


def load_documents(directory, entry):
    filename = entry["file"]
    if Path(filename).name != filename:
        raise CopyError("Invalid private snapshot filename")
    data = gzip.decompress(protect((directory / filename).read_bytes(), decrypt=True))
    if len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise CopyError("Private snapshot content checksum mismatch")
    documents = decode_all(data, codec_options=RAW)
    if len(documents) != entry["count"]:
        raise CopyError("Private snapshot BSON document count mismatch")
    return documents


def normalized_indexes(indexes, include_ttl=False):
    return canonical([index for index in indexes if include_ttl or "expireAfterSeconds" not in index["options"]])


def verify_snapshot(database, manifest):
    expected_names = {entry["name"] for entry in manifest["collections"]}
    if set(database.list_collection_names()) != expected_names:
        raise CopyError("Destination collection inventory differs from the snapshot")
    checks = []
    for entry in manifest["collections"]:
        collection = database.get_collection(entry["name"], codec_options=RAW)
        digest, count = hashlib.sha256(), 0
        with collection.find({}, batch_size=500).sort("_id", 1) as cursor:
            for document in cursor:
                digest.update(document.raw)
                count += 1
        if count != entry["count"] or digest.hexdigest() != entry["sha256"]:
            raise CopyError("Destination document content verification failed; no existing data was overwritten")
        if canonical(database[entry["name"]].options()) != canonical(entry["options"]):
            raise CopyError("Destination collection options differ from the snapshot")
        actual_indexes = [index_definition(index) for index in collection.list_indexes()]
        actual_indexes.sort(key=lambda index: index["options"]["name"])
        if any("expireAfterSeconds" in index["options"] for index in actual_indexes):
            raise CopyError("Destination TTL is active; cannot guarantee retention of every copied document")
        if normalized_indexes(actual_indexes) != normalized_indexes(entry["indexes"]):
            raise CopyError("Destination standard index definitions differ from the snapshot")
        checks.append({"collection": entry["name"], "documents": count, "sha256": digest.hexdigest()})
    return checks


def restore_snapshot(uri, directory, confirm, resume=False):
    directory = snapshot_directory(directory)
    manifest = read_private(directory / "manifest.dpapi")
    if manifest.get("version") != 1 or endpoint(uri) == manifest["source_endpoint"]:
        raise CopyError("Destination must be a different cluster from the source")
    target = fingerprint(uri, TARGET_DB)
    if confirm != target:
        raise CopyError("Destination confirmation fingerprint does not match")
    # Validate EVERY encrypted collection before the first destination write.
    for entry in manifest["collections"]:
        load_documents(directory, entry)
    state_path = directory / ("restore-" + target + ".json")
    with connect(uri) as client:
        hello = client.admin.command("hello")
        if manifest.get("source_replica_set") and hello.get("setName") == manifest["source_replica_set"]:
            raise CopyError("Source and destination resolve to the same replica set")
        database = client[TARGET_DB]
        names = set(database.list_collection_names())
        allowed = {entry["name"] for entry in manifest["collections"]}
        if resume:
            if not state_path.is_file() or json.loads(state_path.read_text()).get("snapshot") != manifest["id"]:
                raise CopyError("Resume requires this tool's own private restore ownership record")
            if not names.issubset(allowed):
                raise CopyError("Unrecognized destination collections; resume refused")
        elif names:
            raise CopyError("Destination is not empty; no collection or document will be replaced")
        state_path.write_text(json.dumps({"snapshot": manifest["id"], "target": target, "status": "in_progress"}))
        for entry in manifest["collections"]:
            if entry["name"] not in names:
                database.create_collection(entry["name"], **entry["options"])
            elif canonical(database[entry["name"]].options()) != canonical(entry["options"]):
                raise CopyError("Existing destination collection settings differ; resume refused")
            collection = database.get_collection(entry["name"], codec_options=RAW)
            if any("expireAfterSeconds" in index for index in collection.list_indexes()):
                raise CopyError("Active destination TTL must be investigated before resuming")
            documents = load_documents(directory, entry)
            for offset in range(0, len(documents), 250):
                batch = documents[offset:offset + 250]
                existing = {BSON.encode({"_id": row["_id"]}): row.raw for row in collection.find({"_id": {"$in": [row["_id"] for row in batch]}})}
                missing = []
                for row in batch:
                    current = existing.get(BSON.encode({"_id": row["_id"]}))
                    if current is not None and current != row.raw:
                        raise CopyError("Existing destination document conflicts; it was not overwritten")
                    if current is None:
                        missing.append(row)
                if missing:
                    collection.insert_many(missing, ordered=True, bypass_document_validation=True)
            indexes = [IndexModel(entry_index["keys"], **entry_index["options"]) for entry_index in entry["indexes"]
                       if entry_index["options"]["name"] != "_id_" and "expireAfterSeconds" not in entry_index["options"]]
            if indexes:
                collection.create_indexes(indexes)
        checks = verify_snapshot(database, manifest)
        deferred = [{"collection": entry["name"], "index": index} for entry in manifest["collections"]
                    for index in entry["indexes"] if "expireAfterSeconds" in index["options"]]
        report = {"snapshot": manifest["id"], "snapshot_utc": manifest["snapshot_utc"], "target": target,
                  "database": TARGET_DB, "collections": len(checks), "documents": sum(row["documents"] for row in checks),
                  "verified": True, "ttl_indexes_deferred": deferred, "collection_checks": checks,
                  "notice": "Exact private copy; do not connect public staging services before security review. TTL intentionally inactive."}
        state_path.write_text(json.dumps({"snapshot": manifest["id"], "target": target, "status": "verified"}))
        write_private(directory / ("verified-" + target + ".dpapi"), report)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("plan", "export", "restore", "verify"))
    parser.add_argument("--source-env", type=Path, default=ROOT / "backend/.env")
    parser.add_argument("--destination-env", type=Path, default=ROOT / ".local-migrations/staging-copy.env")
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--confirm-target")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "export":
            uri, name = source_config(args.source_env)
            path = args.snapshot or ROOT / ".local-backups" / ("staging-copy-" + uuid4().hex)
            result = export_snapshot(uri, name, path)
            print(json.dumps({"snapshot_directory": str(path), "snapshot_utc": result["snapshot_utc"], "collections": len(result["collections"]), "documents": sum(x["count"] for x in result["collections"])}))
        else:
            uri = destination_config(args.destination_env)
            if args.command == "plan":
                source_uri, name = source_config(args.source_env)
                if endpoint(uri) == endpoint(source_uri):
                    raise CopyError("Source and destination endpoints must differ")
                with connect(uri) as client:
                    empty = not client[TARGET_DB].list_collection_names()
                print(json.dumps({"source_database": name, "destination_database": TARGET_DB, "destination_empty": empty, "confirm_target": fingerprint(uri, TARGET_DB)}))
            elif args.command == "restore":
                if not args.snapshot:
                    raise CopyError("Select the verified private snapshot directory")
                result = restore_snapshot(uri, args.snapshot, args.confirm_target, args.resume)
                print(json.dumps({k: result[k] for k in ("snapshot_utc", "database", "collections", "documents", "verified")}))
                print("TTL definitions retained in private manifest; expiry not activated. Production was read-only.")
            else:
                if not args.snapshot:
                    raise CopyError("Select the verified private snapshot directory")
                path = snapshot_directory(args.snapshot)
                manifest = read_private(path / "manifest.dpapi")
                with connect(uri) as client:
                    rows = verify_snapshot(client[TARGET_DB], manifest)
                print(json.dumps({"verified": True, "collections": len(rows), "documents": sum(row["documents"] for row in rows)}))
    except CopyError as error:
        parser.exit(1, str(error) + "\n")
    except (PyMongoError, OSError, ValueError) as error:
        parser.exit(1, "Copy stopped safely: " + type(error).__name__ + "; no driver details or credentials displayed\n")


if __name__ == "__main__":
    main()
