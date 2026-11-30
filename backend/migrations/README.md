# Three-store fresh-start migration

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
