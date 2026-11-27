# Strict review matching and store cooldown management

Initial implementation completed on 27 November 2026. Publication and deployment are tracked separately in Git and Vercel.

## Behavior

Suggestions require the exact rating and language, existing store/global template scope, at least one selected tag, and no tags outside the selected set. Stored and requested tags are compared after trimming and lowercasing. Untagged templates do not match a nonempty selection. Up to three eligible templates are sampled randomly. Stores without a topic selection retain the previous unfiltered-by-topic behavior for backward compatibility.

Regeneration can cycle session exclusions after exhaustion, but never removes selected topics or bypasses cooldowns. The customer controls, voice input, review cards, editing, own-review flow, and Google handoff retain their existing layout. Empty selected-topic results show the requested message. Authenticated previews query actual templates and topics, use unsaved industry settings for super admins, and enforce store membership for normal admins. Preview requests do not claim cooldowns or record copy events.

## Modified and added files

Backend:

- `backend/routes_public.py`: strict suggestions, real preview/topics APIs, store-specific copy claims.
- `backend/review_cooldowns.py` (new): cooldown identity, joins, atomic claims, transaction support, indexes, migration.
- `backend/routes_cooldowns.py` (new): protected management APIs, operation snapshots, confirmation, audit history.
- `backend/routes_store.py`: store-specific cooldown display.
- `backend/routes_super.py`: updated dashboard/library reads; template edits preserve cooldowns by template ID.
- `backend/server.py`: router registration and startup migration.
- `backend/tests/test_review_cooldowns.py` (new): isolated MongoDB integration tests.
- `backend/tests/test_amperaa_api.py`: replaced the obsolete cross-store-blocking assertion with independent availability.

Frontend:

- `frontend/src/console/super/Cooldowns.jsx` (new): Review Cooldown Management.
- `frontend/src/console/super/Cooldowns.test.jsx` (new): confirmation, cancellation, exact record targeting.
- `frontend/src/console/SuperApp.jsx`: super-admin-only navigation and route.
- `frontend/src/console/StoreEditor.jsx`: actual preview topic choices.
- `frontend/src/console/super/Templates.jsx`: corrected cooldown descriptions.
- `frontend/src/console/super/Pages.jsx`: clarified per-store cooldown setting.
- `frontend/src/storefront/ReviewFlow.jsx`: actual preview suggestions and selected-topic empty state.
- `frontend/src/storefront/ReviewFlow.test.jsx` (new): exact keys, regeneration, empty state, preview requests.
- `frontend/craco.config.js`: Jest source alias matches the existing webpack alias.

## Database changes

`review_cooldowns` stores one record per store/template pair. Fields include `store_id`, `review_template_id`, `cooldown_started_at`, `cooldown_expires_at`, `cooldown_status`, `created_at`, `updated_at`, usage count, and a revision for concurrency checks. Expiration is computed from the timestamp, so a stored active record past its expiry is displayed as expired and does not block suggestions.

Indexes:

- Unique `(store_id, review_template_id)`.
- `(store_id, cooldown_status, cooldown_expires_at)`.
- `(cooldown_status, cooldown_expires_at)`.
- Audit history by timestamp and by store/timestamp.
- Operation snapshots by operation ID/record ID.
- Operations by actor/status/confirmation expiry.

Additional collections: `cooldown_audit_logs`, `cooldown_operations`, `cooldown_operation_targets`, `cooldown_migration_issues`, and a version marker in `migrations`. Clearing updates status to `cleared`; it does not delete templates, stores, CSV data, copy events, or audit history.

## Migration

The application database was inspected read-only: 1,086 templates, 45 legacy usage records, 45 copy events, zero new cooldown records. All legacy usage records and copy events had owner IDs. These counts describe the inspection time, not an executed application migration.

At startup, after existing initialization, `migrate_cooldowns()` creates indexes and migrates before the server accepts requests. Newest per-store/template copy events establish cooldowns. Legacy aggregate usage is considered only for its recorded last store/template. Records with missing or unverifiable store/template/timestamp information are retained and reported in `cooldown_migration_issues`; ownership is never broadcast to other stores. Existing new-format records always win. Original usage records and events remain unchanged.

The `store_cooldowns_v1` marker makes completed migration a single-read no-op on later starts. Initial migration uses grouped history, concurrent index creation, and batched writes to fit serverless startup limits. Insert-only writes also make retries after interruption safe and preserve admin-cleared records. Existing per-store historical copy counts populate the usage counter.

Rollout: stop old backend writers before starting the updated backend, so old instances cannot create hash-global cooldowns during migration. Inspect the migration marker's `migrated`/`unresolved` counts and any issue records afterward. No migration was run against the application database during this work; it was exercised only in disposable test databases.

## APIs

All paths below are relative to `/api`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/public/stores/{slug}/suggestions` | Strict eligible sampling and regeneration |
| POST | `/public/stores/{slug}/copy` | Atomic store/template cooldown claim; preserves response shape and usage events |
| POST | `/public/review-preview` | Authenticated real-template preview |
| GET | `/public/review-preview/topics` | Authenticated preview topics |
| GET | `/super/cooldowns` | Search, store/rating/status filters, pagination, sorting, remaining time |
| GET | `/super/cooldowns/stores/{store_id}/templates` | Available/blocked eligible templates |
| POST | `/super/cooldowns/operations/preview` | Validate selection and capture exact affected records/count |
| POST | `/super/cooldowns/operations/{operation_id}/confirm` | Explicitly confirm the captured operation |
| GET | `/super/cooldowns/audit` | Paginated audit history, optionally scoped to a store |

The operation preview accepts `action` (`apply` or `remove`), `scope` (`single`, `bulk`, `store-wide`, `global`), and either explicit record IDs or store/template IDs. Apply uses an explicit duration in days. Global scope supports removal only. Confirmation requires `{ "confirmed": true }`, the same authenticated super admin, and an unexpired, unused operation ID.

Backend role checks protect every management endpoint. IDs and store/template assignment are validated before applying cooldowns; apply eligibility is checked again at confirmation. Snapshot revision checks protect newer cooldowns from stale confirmations. Normal store admins and unauthenticated users cannot execute these actions.

## Super admin features

The new `/super/cooldowns` section uses the existing console components and styling. It includes the requested store/template details, tags, rating, timestamps, remaining time, status, actions, text/store/template-ID search, store/rating/status filters, pagination and sorting. It supports single and checked-record removal, clearing one or multiple stores, all-platform clearing, and apply/remove for selected templates across selected stores. Available/blocked template browsing is scoped to the selected store. Every removal/apply requires a count preview and confirmation, including the requested global confirmation text.

Operation snapshots are stored separately to avoid MongoDB's document size limit for platform-wide clears. Writes run in batches of 25 with transactions on replica sets/sharded MongoDB. Standalone MongoDB uses atomic record updates with durable audit intents. On interruption, the operation is marked failed; completed batches remain auditable. Refresh and preview the remaining records before retrying. Each successful record mutation logs admin ID/name, action/type, store, template IDs, previous/new status, prior record, timestamp, and outcome.

## Verification

Backend command (PowerShell, repository root):

```powershell
$env:RUN_REVIEW_DB_TESTS='1'
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_review_cooldowns.py backend/tests/test_hospitality.py -q --tb=short
```

Tests use a freshly generated `rct_` database for each test and drop only that exact generated database. They never use configured `DB_NAME` for writes or cleanup. The configured MongoDB connection is used, so explicit integration opt-in is required.

Coverage includes selected-tag combinations, normalization, extra-tag rejection, empty results, exact language/rating, scope, session cycling, cross-store independence, same-store conflicts, expiry, concurrent claims, single/bulk/store/global actions, audit preservation, invalid/unassigned IDs, authentication and roles, explicit confirmation/replay protection, stale revisions, standalone fallback, preview membership/topics, CSV tag retention, template edits, migration idempotence, and multi-batch platform-wide clearing. Existing hospitality regressions are also included.

Frontend commands, from `frontend`:

```powershell
$env:CI='true'
npm.cmd test -- --watchAll=false --runInBand
npm.cmd run build
```

Frontend: 6 suites / 28 tests passed. Production build compiled successfully. Python compilation and `git diff --check` passed. Backend: 38 tests passed (20 review/cooldown integration tests and 18 existing hospitality regression tests). Only existing dependency deprecation warnings were reported.

## Operational limits

- Apply selections allow up to 100 stores, 1,000 template IDs, and 10,000 store/template pairs per request. Explicit record selections allow 1,000 IDs. Store-wide and platform-wide removal snapshot all matching active cooldowns.
- Confirmation expires after 10 minutes. Records changed after preview are skipped; they require a fresh preview.
- Transactions are per batch, so interrupted large operations may have completed earlier batches. Audits and operation state preserve that outcome.
- The existing live-server API suites were not run against the application database because they mutate application data. Their relevant changed behavior is covered by the isolated integration suite; the old cross-store assertion was updated.
- No live browser visual inspection or deployment was performed. Component tests and the production build validate frontend integration.
