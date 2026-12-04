# Implementation Notes

## Layout
- `backend/core.py` — DB client, auth helpers (Argon2, JWT cookies, token versioning), RBAC (`require_roles`, `store_access`, `require_feature`, `require_perm`), Mongo-backed rate limiting, audit log, text normalization/hash.
- `backend/routes_auth.py` — login (5-fail lockout), customer register, refresh, logout, me, change password.
- `backend/routes_public.py` — single bootstrap endpoint (store + features + socials + menu + stamp program), host resolver, analytics events, `/go/{slug}` tracked Google redirect, suggestions, copy (cooldown), customer stamp endpoints.
- `backend/routes_store.py` — tenant-scoped (`/api/stores/{id}`) profile, analytics, reviews, menu, stamps/rewards. Super Admin passes; store admins need a membership.
- `backend/routes_super.py` — stores, owners, categories, templates (CRUD, CSV import, bulk assign), usage, domains, global stamps, audit, settings.
- `backend/routes_media.py` — R2 presign/confirm/delete.
- `frontend/src/storefront/*` — customer components; `StoreView` is used by both the live page and the admin live preview.
- `frontend/src/console/*` — shared console pages reused by Store Admin (`/admin`) and Super Admin (`/super`).

## Review cooldown
`review_usage` is keyed by the canonical text hash (`_id`). Copy runs `find_one_and_update({_id: hash, next_eligible_at <= now}, ..., upsert=True)`. If the template is in cooldown, the upsert collides with the existing `_id` → DuplicateKeyError → HTTP 409. This is a single atomic operation, so concurrent copies cannot both succeed. Shown/regenerated templates are never marked used.

## Stamps
Grant: conditional `$inc` only while `stamps < target` and status active, plus unique `idempotency_key` transaction. Redeem: unique `(card_id, cycle)` redemption record + conditional status flip; card resets to a new cycle. Staff cannot stamp/redeem their own card.

## Collections
users, stores (embedded features/permissions/social links), store_memberships, store_domains, categories, media, menu_categories, menu_items, review_templates, review_usage, review_usage_events, analytics_events (400-day TTL), stamp_programs, stamp_requests, stamp_cards, stamp_transactions, reward_redemptions, audit_logs, settings, rate_limits, login_attempts.


## Production stabilization ? 4 December 2026

**PASS for the executed local, deployment-independent readiness gate.** This is conditional release readiness: credential rotation, actual environment configuration and future deployment verification still require the operator. No commit/push/merge/deployment or production database change was performed. Detailed source inventory, bugs fixed, scope limits and measured results are in [PERFORMANCE_SECURITY_AUDIT.md](PERFORMANCE_SECURITY_AUDIT.md#final-production-readiness--4-december-2026).

### PASS ? implementation and executed checks

- Atomic Razorpay settlement now commits paid status, subscription, invoice and counter together. Failure injection rolls everything back; signed retry/webhook repetition fulfills once. Malformed signed webhook payloads return 400.
- Password recovery checks mocked email status, removes an unsent credential on failure and preserves a generic response. Successful delivery/reset/replay rejection and deleted-account reset handling are tested. Production rejects placeholder signing secrets and invalid explicitly configured recovery origins.
- Database failures return a safe no-store 503. Access logs strip query credentials and receipt capabilities; no outbound HTTP INFO URLs are logged. Public browser environment variables are checked for private configuration before either build path exposes them.
- Private .env files remain on disk and ignored/untracked. New .env.example files contain placeholders only. `tools/package_source.py` packages Git-visible source while excluding local/private/generated files and checking for copied private environment values. Generated browser JS/maps and ZIP entries were checked without printing values.
- Advisory-driven dependency updates passed **237 frontend tests / 41 suites**, **265 backend tests plus 52 subtests** (25 isolated modules), a normal CI=true CRA production build and a separate staged Vite build. `pip check` reports no broken requirements. Runtime pip-audit, Yarn audit and staged npm audit each report zero known vulnerabilities. Vite is still a separate migration exercise.
- Built-browser smoke tests passed 15 business-admin and 14 super-admin screens with real local authentication/logout and no page/API errors. Current customer flows passed registration, account switching/cross-tab logout, shared cache, review/language, menu pagination/search, checkout/receipt, booking and feedback checks.
- Current local public render: 459 ms while optional auth was held five seconds; warm bootstrap median 6.78 ms over 15 requests; initial indexed menu query 3 ms with eight documents examined. Failed auth/slow images also allowed rendering. These are synthetic local results, not production promises.
- A separate disposable replica set verified transactions, tenant boundaries, cooldowns, aggregates, pagination, maintenance checkpoints/idempotency and the Motor rollback query path. CLI maintenance dry-run was executed. Provisioning was applied only to generated isolated databases. Local production profile health/readiness, disabled API docs, security headers and invalid-secret startup rejection passed.
- Google identity, Google Business refresh/sync, Razorpay signatures/settlement, email delivery, R2 byte re-encoding/multipart uploads and AI provider behavior used mocks. No live transaction, email, upload or Google API action was executed.

### FAIL

No unresolved blocker in the executed local scope. The historical shared-HTTP-server requests-based suites were not run; the audit identifies that exclusion and the current isolated/browser coverage. Framework/build warnings and environment-specific load profiling remain documented technical work.

### DEFERRED

Vercel preview/production testing and custom-domain DNS/SSL/routing verification are deliberately outside this phase. Keep all existing Vercel/custom-domain code and configuration. These checks require a later separately authorized deployment verification phase.

### MANUAL ACTION REQUIRED ? configuration, maintenance and distribution

Use Python 3.12 (tested); patched runtime dependencies require Python 3.11+. Copy backend/.env.example only when setting up a new environment, never overwrite an existing private .env. Mandatory runtime settings are MONGO_URL, DB_NAME and JWT_SECRET. Set ENVIRONMENT=production, AUTH_COOKIE_SECURE=true, exact HTTPS CORS_ORIGINS, and PUBLIC_APP_ORIGIN (or FRONTEND_URL) on production. Use a replica set/Atlas topology because stamp and billing transactions require it. Pool/timeouts and MONGO_DRIVER defaults are shown in the example. TRUSTED_PROXY_CIDRS is only for actual trusted non-Vercel hops. Every REACT_APP_* value is public; the frontend example contains only the backend URL.

Optional integrations use GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET, RESEND_API_KEY/RESEND_FROM, RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET/RAZORPAY_WEBHOOK_SECRET, R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET/R2_PUBLIC_URL, OPENAI_API_KEY/AI_MODEL/AI_COST_PER_1K_TOKENS, WEBHOOK_CRON_SECRET and existing CF_API_TOKEN/CF_ZONE_ID/CNAME_TARGET domain support. Blank optional values leave providers unconfigured. SUPER_ADMIN_* and DEMO_ADMIN_* are only for a separately deliberate optional seed action; startup never seeds accounts.

Run from the repository root, with the intended environment configured:

```powershell
# Plan only; does not run provisioning.
python backend/maintenance.py
# Execute only against the reviewed, backed-up target after authorization.
python backend/maintenance.py --apply
# Safe source package; preserves local .env files and excludes them from the ZIP.
python tools/package_source.py --output .cache/release-source.zip
```

Maintenance takes a renewable lease and records four versioned checkpoints (indexes/store codes/cooldowns/tag normalization). A second successful invocation is a no-op for completed steps. It is additive, does not delete business data and does not run during API startup. Do not use reset scripts for release. Keep the Motor rollback dependency during staging; MONGO_DRIVER=motor selects it, while pymongo_async is the default. Legacy stateless refresh sessions require one new sign-in.

Rotate potentially exposed credential categories from the old populated archive: database credentials, JWT key, shared administrator/demo passwords, Razorpay and webhook secrets, R2 credentials, Cloudflare token, Resend key, Google OAuth secret, OpenAI key and cron/webhook bearer secret, wherever they were populated/shared. No secret values are included here and no external rotation was attempted. Verify actual provider account/sandbox settings and the eventual hosting headers/CSP/deployment checks before authorizing a production release.

Final cleanup verified: the generated readiness fixture was dropped and task-owned API/static/access-log services plus the separate replica set were stopped. Existing development .env files and MongoDB on port 27017 were preserved. Real local Uvicorn production-profile access logs also passed synthetic query/capability redaction.


## Git development workflow and Render staging setup ? 4 December 2026

This new phase separately authorizes a development commit/push; earlier local-only
statements refer to their original implementation/readiness phases. Production GitHub
main was verified at 20c7cb67344c720a8773ab7c21af0ead09d3fbd8, and development was created
from that exact base while preserving all completed changes. A local backup branch
was created. The owner selected GitHub remote github/development because origin is
Bitbucket; no remote was repointed.

See [DEPLOYMENT_WORKFLOW.md](DEPLOYMENT_WORKFLOW.md) for the full branch/Render setup,
explicit configuration contracts and reviewed promotion steps. Added strict environment
values and deployment identity, a pre-client staging DB-name/URI guard, authenticated
privilege and replica checks, staging integration boundaries, manual synthetic seed,
Render Blueprint and CI. Legacy production migration tools now refuse staging.
No production data/environment or live Vercel setting was changed.

Verification: 294 backend tests plus 52 subtests on a new authenticated local replica;
237 frontend tests/41 suites; same-origin Render CRA build; official Render JSON schema;
actionlint. A real staging-only DB user passed, a broad user failed, startup provisioned
nothing, and explicit maintenance/synthetic seeding were idempotent. Production-mode
staging secure login/logout, bootstrap and readiness passed locally. External providers
were disabled. Actual Render/Atlas creation is manual and was not performed.

Manual items: create the new Atlas/staging-only credentials, import the Blueprint from
development, confirm actual proxy/origin URLs and CI gate, verify staging edge cookies
and streaming, and configure/verify reviewed main-branch rules. Branch-protection API
inspection returned HTTP 403; Vercel project metadata credentials were unavailable.
Neither setting was modified. Verify that the existing Vercel production branch remains
main before relying on automatic deployment behavior. No PR was automatically opened,
approved or merged. Production deployment/migration remains unauthorized.
