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
