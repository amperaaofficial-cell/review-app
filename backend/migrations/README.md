# Database migration tools

## Copy production to a separate staging cluster without deleting data

Use **clone_database.py**, not the legacy reset tools below, for a complete private
copy of the current application database. By default it reads backend/.env as
the source without changing it; `--source-env PRIVATE_FILE` selects another source.
Local development now uses staging, so **backend/.env is no longer a production
source**. For any new production snapshot, supply an independently verified private
source file containing MONGO_URL and DB_NAME. The destination is always amperaa_staging on a
different cluster. The owner's exact-copy request includes personal/authentication
records; this tool does not silently sanitize or omit them. Keep the clone private
and disconnected from public staging/jobs until a separate security review.

Save the destination URI only in the ignored private file
`.local-migrations/staging-copy.env`:

```dotenv
DESTINATION_MONGO_URL=mongodb+srv://STAGING_USER:URL_ENCODED_PASSWORD@NEW_CLUSTER/
```

Do not paste passwords into chat, shell history, source or command arguments. Use
a rotated credential if a password was shared in a screenshot. This one-time copy
credential is separate from the restricted staging-only runtime user required by
the staging runtime configuration on Vercel or Render.

From the repository root:

```powershell
python backend/migrations/clone_database.py plan --source-env .local-migrations/verified-production-source.env
python backend/migrations/clone_database.py export --source-env .local-migrations/verified-production-source.env --snapshot .local-backups/UNIQUE_SNAPSHOT
python backend/migrations/clone_database.py restore --snapshot .local-backups/UNIQUE_SNAPSHOT --confirm-target FINGERPRINT_FROM_PLAN
python backend/migrations/clone_database.py verify --snapshot .local-backups/UNIQUE_SNAPSHOT
```

The export uses one MongoDB snapshot session across all collections and records
its point-in-time timestamp. Production writes may continue normally; records
written after that timestamp belong to a later snapshot, not this copy. Every
source cursor is checked against a count from the same snapshot. Raw BSON preserves
IDs, dates, decimal/binary/integer types, field contents and relationships. Empty
collections, collection validation/collation options and regular index definitions
are included. Atlas Search metadata is checked. Unsupported special namespaces,
views, capped/time-series/encrypted collections, special indexes, schema changes
during export or snapshot-read failure stop the operation rather than silently
omitting anything. The current inspected source has ordinary collections/indexes.

All collection data and the manifest are compressed and encrypted with Windows
DPAPI under the ignored `.local-backups` directory. They require the same Windows
account to decrypt. No plaintext document dump or credentials are logged. The
operator memory budget is 128 MiB per collection; larger collections fail safely.
MongoDB-managed collection UUIDs are newly assigned in the destination; application
document IDs and BSON contents are preserved exactly.

Restore validates every encrypted file/checksum before its first destination write.
It refuses a nonempty destination and rejects matching endpoints or replica-set
identities. No source update/delete/drop/rename or application maintenance is run.
No existing destination document is overwritten. An interrupted owned restore can
be retried with --resume; it accepts only identical existing records and reports
conflicts instead of replacing them. Failure leaves any copied destination data
in place for investigation, never deletes or resets it automatically.

Final verification compares collection inventory, each raw BSON content hash and
exact document count, options and non-TTL indexes. **TTL indexes intentionally stay
inactive in the destination** so expired records cannot disappear from the exact
copy. Their complete original definitions remain in the encrypted manifest/report.
Running ordinary maintenance later could activate TTL expiry; obtain an explicit
decision before doing so. Do not report all indexes as active while TTL is deferred.

This is a MongoDB database copy. Atlas accounts/network settings, external R2 file
bytes, DNS and provider configuration are not copied. Existing media URL fields are
preserved, so they may still reference production assets. Copied OAuth connections,
customer details and authentication records are sensitive: do not expose the exact
clone publicly or enable outbound integrations against it without separate review.
No production deployment/environment/database modification is part of this tool.

For automated operator verification, `test_database_clone.py` includes dedicated
two-replica integration tests. They require CLONE_SOURCE_TEST_URI and
CLONE_DESTINATION_TEST_URI pointing only at newly owned local replica sets whose
names start with clone_source_tests_ / clone_destination_tests_. Ordinary CI runs
the offline checks and leaves this explicit operator integration selection separate.

### Completed staging copy — 4 December 2026

The complete application snapshot at **15:23:12 UTC / 20:53:12 IST** was copied to
`amperaa_staging` on the owner's new, separate Atlas cluster. The destination was
empty before restoration. All **54 collections / 12,466 documents** passed both
restore-time and independent count/raw-BSON hash verification. Collection settings
and **159 non-TTL indexes** matched. The **five TTL index definitions** remain in
the encrypted manifest, intentionally inactive in the copy to retain expired data.
Production was read-only; no production record was updated or deleted.

The encrypted snapshot and detailed verification report are retained under the
ignored private backup directory recorded in `.cache/clone-final-verification.json`.
Connection credentials remain only in ignored private configuration, never source.
The copy contains sensitive production data and is not connected to public staging
services. Production changes after the snapshot timestamp are not continuously
replicated. Keep provider actions disabled until separate staging security setup.

## Legacy three-store fresh-start migration

`fresh_start.py` is an operator-run tool. Importing it, starting the app, building,
or deploying does not execute a migration. The completed production reset must
not be repeated as part of deployment.

The profile prepares Amperaa, Oneiros Sports Club, and Oneiros Sports Cafe with
codes 1001–1003, five review topics each, scoped accounts, catalogs, and cafe QRs.
It preserves the configured super-admin identity and password hash. No reviews,
orders, purchases, or customer activity are generated.

Run from the repository root using the backend Python environment:

```powershell
.\backend\.venv\Scripts\python.exe backend/migrations/fresh_start.py --help
.\backend\.venv\Scripts\python.exe -m pytest backend/tests/test_fresh_start.py -q
```

Preparation reads the database configuration and super-admin credentials from
`backend/.env`, and the seven account passwords as a JSON object on stdin. Never
put password values in source, shell history, or command arguments. Preparation
downloads reference assets and writes a protected plan; it does not replace data.
`verify` validates the local plan against application models and cached images.

Private plans, downloaded assets, reports, and consistent database backups stay
under the ignored `.local-migrations/` and `.local-backups/` directories. Plans
and backups use Windows DPAPI and require the same Windows account to decrypt.
They are not deployable assets or portable backup files.

`apply` requires both `--allow-production-reset` and `--confirm-target` with the
matching database fingerprint. It verifies the existing administrator, enables
the maintenance fence, takes a verified snapshot backup, replaces records, and
validates counts and the administrator hash. On failure it attempts restoration
under the fence. Use `--public-origin` to check the deployed fence before deletion.
Do not invoke `apply` without a separate, explicit database-reset instruction.

The default review threshold is 1,000 per store; `--allow-empty-reviews` permits
an explicitly authorized reset without reviews. The optional `import-reviews`
command only changes a local plan, not live records. JSONL input requires the
original Google review ID, exact store slug, rating, author, text, HTTPS Google
source URL, timezone-aware publication timestamp, and tags from that store's
five topic keys. Source URLs do not establish authenticity: use authorized
original records and verify provenance separately. Other platforms belong in a
source-specific feedback display, not the Google screen. Reviews never become
repostable review templates.

## Add one doctor clinic

`add_clinic.py` is a separate additive migration for the publicly sourced Aarav
Clinic profile. It does not invoke the fresh-start reset. It adds one store,
three service catalogs, three categories, eight featured information cards,
three gallery photos, and two QR links. The configured super admin manages it;
no users, reviews, patient records, purchases or appointments are generated.

The page identifies itself as an independent reference profile and links to the
official clinic. In-app patient intake and booking stay disabled because the
clinic has not connected an operator account. Published phone, website and
WhatsApp links let visitors contact the clinic directly. Prices remain unset.

```powershell
.\backend\.venv\Scripts\python.exe backend/migrations/add_clinic.py prepare
.\backend\.venv\Scripts\python.exe backend/migrations/add_clinic.py verify
```

Preparation verifies remote images, local application models and tenant links,
and saves a DPAPI-protected plan in `.local-migrations/clinic-addition/`. Run
`apply --confirm-target <prepared-fingerprint>` only for an authorized store
addition. It takes a protected snapshot backup, allocates a free four-digit
code, and inserts the store and children in a single MongoDB transaction with
a migration receipt. A rerun is a no-op. A conflicting existing slug is never
overwritten. There are no deletes or updates of existing stores or accounts.

### Enable clinic engagement

`enable_clinic_engagement.py --confirm-target <fingerprint>` is a separate,
authorized follow-up migration. It enables the clinic review tab, customer
sign-in and appointment requests, adds five review topics and three QR links,
and exposes review and booking actions on the homepage. It does not insert
reviews or change the other stores. Requests in this independent reference
profile require confirmation in this app; direct clinic appointments use the
published clinic contact details. Super admin can manage requests. A separate
clinic-admin login requires an email supplied by the operator; it must not be
inferred from a third-party doctor's public email address.
