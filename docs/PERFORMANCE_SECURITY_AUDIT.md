# Amperaa performance and security audit

Audit date: 4 December 2026. Status: source audit and local baseline; application implementation has not started.

The highest-priority confirmed defect is the public storefront's dependency on optional authentication. `ServiceProvider` hides the whole storefront until `/auth/me` finishes, and Axios attempts refresh after an anonymous 401. The public bootstrap also serially assembles whole feature datasets including up to 500 menu items.

This report precedes application code changes, as requested. No commit, push, merge, deployment, production load test, or database migration was performed.

## Scope and evidence

Repository-wide source inventory and searches covered backend routes/helpers, frontend pages/storefront/console/UI components, query keys, polling, API calls, auth, dependency manifests, Vercel configuration, migrations and test organization. The inventory includes 216 decorated HTTP routes and 119 non-test JavaScript/JSX source files. Detailed inspection concentrated on rendering, sessions, authorization, database queries, startup, uploads, payments and streams. Static inventory is not exhaustive manual verification of every interaction or endpoint combination.

Generated output, dependencies, caches, backups and environment values are excluded as application source. Credentials were not printed. No production incident, active compromise, universal cross-tenant access or measured scalability limit is asserted.

Baseline results:

- Frontend: 35 suites, 218 tests passed; Jest reported 26.515 seconds. Existing Radix dialog description warning.
- Backend: eight isolated modules passed: 67 tests and 17 subtests; four framework deprecation warnings. Existing two-worker pytest configuration retained.
- Backend selection: checkout auth, pagination, ordering controls, startup indexes, QR routing, review topics, reset protection and store codes. This is not the full backend integration suite.
- Production frontend build compiled successfully with CI=true. Gzip sizes: main JavaScript 110.18 kB, main CSS 18.01 kB, shared chunk containing StoreView/Hospitality/ReviewFlow 35.99 kB. Largest chunk is 127.08 kB and contains Recharts. These are build sizes, not first-load transfer totals.
- Backend pip check: no broken installed requirements. This does not establish vulnerability status or exact parity with every pinned requirement.
- Browser waterfalls, Core Web Vitals, API percentiles, Atlas connections, cold-start durations and executionStats remain unmeasured.

## Customer rendering and request findings

Each entry identifies source/function, current behavior and cause, impact, security implications, recommendation and priority. Paths are repository relative.

**F01 | High | Public rendering waits for authentication.** `frontend/src/storefront/Hospitality.jsx:ServiceProvider`, `storefront/hooks.js:useMe`, `lib/api.js:response interceptor`. The provider always enables useMe outside preview and returns StoreSkeleton during loading. A guest 401 attempts `/auth/refresh` before rejecting. Optional session work therefore delays all public children, even without customer features. Security: retain checkout/account gates. Fix: immediate public children with separate optional session resolution; distinguish anonymous probes from refresh-eligible requests. Use an anonymous-success session probe or non-sensitive server hint; never expose HttpOnly tokens.

**F02 | High | Bootstrap downloads feature libraries.** `backend/routes_public.py:public_payload`, `routes_v3_public.py:v3_payload`. Serial reads load up to 100 categories, 500 items, 50 catalogs, 100 topics and 50 offers, plus stamp/loyalty configuration. Most nested results use full documents or exclusion projections. Impact: more round trips and payload bytes as features grow, plus silent truncation. Security: nested public schemas need allowlists; no verified customer-account leak in this bootstrap. Fix: compact bootstrap and independent paginated feature endpoints; retain bounded homepage cards. Migrate Home, Explore, ItemView, ReviewFlow, Rewards, checkout and previews before removing arrays.

**F03 | High | Private keys omit customer identity.** `frontend/src/storefront/AccountView.jsx` preferences/favorites/notifications/feedback, `Rewards.jsx` loyalty/preferences/passport, `StampSection.jsx:StampSection`, `Feedback.jsx:BookingView`. Keys include `[prefs, slug]`, `[favs, slug]`, `[notifs]`, `[passport]`, `[stamps-me, slug]`, `[my-bookings, slug]`. Login generally invalidates only `[me]`. Impact/security: fresh previous-account data can remain available after an identity change. Fix: store ID and customer ID in private keys; cancel/purge private queries on every identity transition before rendering the new user.

**F04 | High | Console and customer sessions have separate state owners.** `frontend/src/lib/auth.jsx:AuthProvider.reload/logout`, `storefront/hooks.js:useMe/signOutCustomer`, `pages/Login.jsx:onSubmit`. Console uses local state/direct requests, customer uses Query. Console logout does not clear QueryClient and console login does not synchronize `[me]`. Impact: duplicate session work and stale identity across routes. Security: private console data remains in memory after logout. Fix: shared session boundary and identity transition coordinator, clearing all private caches while retaining public data.

**F05 | Medium | Query cancellation and lifecycle policies are incomplete.** `frontend/src/index.js:QueryClient`, `lib/api.js:get`, query functions throughout pages/storefront/console. Global staleTime=60 seconds and focus refetch=false already help. gcTime/retry mostly use defaults; get does not accept AbortSignal and callers largely ignore it. Impact: retries, remount refetches and obsolete work. Security: late identity responses need guards too. Fix: explicit public/private policies, status-aware retries, gcTime and signal propagation. Identical keys already deduplicate; do not add a competing cache.

**F06 | Medium | Shared public caching exists but invalidation varies.** `pages/StorePage.jsx`, `pages/Extra.jsx`, StoreEditor/MenuManager/v3 mutations. `[public-store, slug]` already shares common data across tabs. MenuManager invalidates public-store; several configuration mutations invalidate only console queries. Impact: stale branding/home content or large remount refetches after staleTime. Security: feature visibility must never replace server checks. Fix: consistent invalidation and public revision/ETag policy.

**F07 | Medium | Host and QR resolution precede bootstrap.** `pages/StorePage.jsx:hostQ`, `pages/QrLanding.jsx`, `backend/routes_public.py:resolve`, `routes_v3_public.py:resolve_qr`. Impact: extra initial request waterfall. Security: hostname and validated mapping must participate in cache identity. Fix: compact bootstrap by approved host or safe bootstrap identity with QR resolution; preserve QR analytics and destination behavior and invalidate domain remaps.

## Polling and streaming findings

**F08 | High | Availability and table context poll throughout the storefront.** `storefront/Hospitality.jsx:VisitServiceProvider`. Availability polls every five seconds when service entitlements exist; table context every five seconds when a QR exists, independent of selected tab. Availability forces focus refetch too. Impact: this pair schedules 24 requests per visible minute, before tracking; calculated schedule, not observed production traffic. Security: final server availability checks remain authoritative. Fix: cache stable QR context, slower idle availability, interaction revalidation and explicit background policy. Query intervals normally pause hidden tabs by default; no contrary setting was found here.

**F09 | High | Streams and intervals duplicate snapshots.** `storefront/ServiceTracking.jsx:TrackingPanel`, `Hospitality.jsx:ServiceBar`, `console/ServiceDesk.jsx`, `backend/routes_hospitality.py:tracking_stream/service_stream`. Customer tracking has five-second Query polling and SSE invalidations; backend SSE queries snapshots every three seconds, console every two seconds. ServiceBar adds five-second summary polling and console has interval fallback. Impact: repeated DB work and long serverless invocations. Security: preserve session/permission revalidation. Fix: one active update path, fallback only disconnected, visibility-aware streams, compact revision checks and terminal-state stopping. Check actual Vercel stream limits before changing transport.

**F10 | Medium | Terminal receipts keep polling.** `Hospitality.jsx:receipt query`. Correctly limited to an open modal, but four-second polling continues after completion/cancellation/decline. Impact: calls with no expected status changes. Security: late billing changes still need revalidation. Fix: status-aware intervals plus manual/focus refresh for late changes.

**F11 | Medium | Administrative intervals compound report cost.** BookingCountBadge, ServiceCountBadge, OrderingControls, v3/kitv3, super/Stores, StoreReviewAlertBadge, ReviewAnalytics and Cooldowns poll at 10–30 seconds, sometimes fetching full inventory/reports. Impact depends on active consoles/cardinality. Security: preserve backend revocation. Fix: active-view policies and compact counts/revisions; avoid unrelated full inventory refreshes.

## Database and runtime findings

**F12 | High | Review selection joins/counts the matched library before sampling.** `backend/routes_public.py:sample_eligible`, `review_cooldowns.py:cooldown_lookup`, `review_topic_normalization.py:normalized_topic_expression`. Computed tag normalization uses `$expr`; every candidate gets a cooldown lookup before `$facet` exact count and `$sample`. Impact grows with eligible library even for three results; computed tags do not allow simple indexed tag equality. Security: preserve store/template exclusions, languages and atomic copy-time cooldown claim. Fix: additive normalized tag keys, branch/lookup explain, early projections, and benchmark count alternatives. Bounded candidate sampling requires distribution/fallback validation to preserve selection semantics.

**F13 | Medium | Existing indexes require query-specific validation.** `seed.py:ensure_indexes`, `review_cooldowns.py:migrate_cooldowns`. Tenant, review, cooldown uniqueness, user, TTL and service ownership indexes already exist. Menu definitions do not fully match every public active/filter/sort shape; stable cursors add `_id`. Impact: possible residual filtering/sorts, not a verified collection scan. Security: retain uniqueness and ownership. Fix: executionStats before adding compounds; neither deployed index presence nor a faster plan is proven by source definitions.

**F14 | High | Lists and checkout contain N+1 reads.** `routes_v3_public.py:passport`, `routes_v3_store.py:list_catalogs/list_offers`, `routes_hospitality.py:price_lines`. Passport performs five distinct queries plus up to four reads per store; catalogs count per catalog; offers count twice per offer; pricing fetches each item and sometimes its catalog. Impact: sequential round trips scale with rows. Security: retain tenant/customer filters, authoritative prices and redemption checks. Fix: scoped `$in` batches/grouped counts, then bounded independent parallel reads; avoid indiscriminate concurrent transactional writes.

**F15 | Medium | Offset pagination and legacy list caps remain.** `table_pagination.py:table_find`, `routes_hospitality.py:tracking_snapshot`, public/private favorites, notifications and bookings. Generic table pagination correctly bounds sizes and adds an `_id` tie-breaker, but uses skip/exact totals; several lists cap without continuation. Impact: deep-page cost and incomplete histories. Security: validate cursors and bind filters/tenant/order. Fix: cursor pages for growing customer datasets with bounded sizes and has_more; preserve console offsets/totals until callers migrate.

**F16 | High | Bulk administrative work loads large datasets.** `routes_cooldowns.py:resolve_targets/preview_operation`, `routes_v3_store.py:customers/audience/run_campaign/v3_metrics`, `review_cooldowns.py:migrate_cooldowns`. Cooldown removal loads all rows; applying up to 10,000 pairs queries per pair. Campaigns materialize up to 20,000 preferences/accounts and check each delivery; initial migration loads complete ID sets. Impact: memory/timeouts and interrupted work. Security: retain previews, audit, revisions, consent and uniqueness. Fix: batches, checkpoints, grouped lookups, idempotent delivery keys; no new infrastructure without measured need.

**F17 | High | Runtime startup performs maintenance.** `server.py:startup`, `startup_indexes.py:ensure_indexes_with_retry`, `seed.py:seed_all/migrate_v3/migrate_v3b`, `store_codes.py:backfill_store_codes`, `review_cooldowns.py:migrate_cooldowns`. Each instance ensures many indexes and enters seeding/backfill/migration paths. Markers and managed-bootstrap guards reduce some work but do not coordinate all first runs. Impact: cold-start latency, competing provisioning and retry delays. Security: runtime DB permissions include maintenance operations; seed effects depend on environment. Fix: additive maintenance CLI with lease/checkpoints/validation; minimal startup, preserving readiness and reset fencing.

**F18 | Medium | Reset fencing adds a DB read per API call.** `server.py:csrf_origin_guard`, `reset_protection.py:reset_maintenance_response`. Except health, almost every API request reads reset state. Impact: extra round trip on public/private paths. Security: fence protects operator resets; do not remove or casually cache it. Fix: controlled maintenance workflow or explicit revision/lease design with immediate activation guarantees, validated under concurrent traffic.

**F19 | Medium | Pool/timeouts are incomplete in code.** `core.py:client construction` has one runtime Motor client, maxPoolSize=50, no explicit connection/selection/wait-queue/socket timeouts. URI options may override behavior; not inspected. Impact: possible many-instance connection pressure/long failures. Security: TLS, Atlas network and least privilege need environment review. Fix: validated configurable budgets from Atlas capacity and instance concurrency, timeout metrics and reliable close; do not arbitrarily raise pool size.

**F20 | Medium | Readiness and timing baseline are missing.** `server.py:health/startup`. Health returns process status without DB readiness; startup milestones lack durations; no runtime executionStats or Server-Timing instrumentation found. Impact: cold/query/network costs cannot be distinguished. Security: diagnostics must not disclose internals or secrets. Fix: bounded readiness, request IDs, sampled query/request/startup timings, error/connection metrics and controlled profiling.

## Security findings

**F21 | Critical when email recovery is enabled | Recovery URL trusts caller Origin.** `routes_auth.py:forgot` inserts unvalidated request Origin into an emailed password-reset URL and HTML attribute. A caller can request a victim reset email with an attacker destination; following it can disclose the reset token to that destination. Verified construction flaw; enabled email service/exploitation not tested. Performance: no benefit. Fix: approved configured frontend or verified tenant origin selected through trusted routing, HTML escaping, regression tests for arbitrary/missing/malformed/custom origins. Do not use arbitrary headers to select recovery destinations.

**F22 | High | Refresh tokens lack persisted rotation/revocation.** `core.py:make_token/set_auth_cookies`, `routes_auth.py:refresh/logout`. JWTs contain user/version/expiry without a unique persisted refresh session. Refresh reissues without consuming prior credentials; logout only clears cookies. Security: a copied refresh token survives logout until expiry or version change. Password changes/resets already increment token_version; preserve this. Impact: new security records require indexed operations. Fix: hashed server-side refresh credentials, atomic rotation, family reuse detection, logout/session revocation and refresh rate limits; no raw credentials in browser caches.

**F23 | High, configuration dependent | Production secret/cookie policy is not validated.** `core.py:_secret/set_auth_cookies`, `server.py:startup`. Secret read on use without startup strength checks; cookies already HttpOnly/Secure-default/SameSite=Lax, but environment can disable Secure in production. Access is 30 minutes, refresh seven days. Security: weak secret/insecure production cookies would be serious; actual values unknown. Impact: failures reach runtime. Fix: fail-fast production validation, deliberate local HTTP support, tested custom-domain policy and shorter access lifetime with reliable refresh.

**F24 | High, configuration dependent | CORS and Origin checks are incomplete.** `server.py:CORS configuration/csrf_origin_guard`. Wildcard configuration becomes all-origin regex with credentials; missing Origin is accepted on cookie mutations. Guard compares netloc rather than complete origin and trusts host/forwarded-host. Active custom domains can pass guard without matching dynamic CORS. Impact: failures or broad policy. Security: CSRF risk depends on cookie/site context; Lax already mitigates some cases. Fix: exact approved scheme/host/port, reject invalid/null/missing browser origins on cookie mutations, appropriate CSRF token policy, explicit signed-webhook/bearer exceptions.

**F25 | High, infrastructure dependent | Forwarded IP is trusted unconditionally.** `core.py:client_ip/rate_limit`, `routes_auth.py:login/refresh`. First x-forwarded-for value drives limits. Login/register/Google/forgot/reset already limited; refresh is not. Login lockout is IP+email. Impact: DB writes for limits. Security: spoofing may evade protection if deployed edge does not sanitize; bypass not verified. Fix: known-proxy/provider trust, account-aware limits and edge controls; limit refresh and sensitive actions while preserving non-enumerating recovery.

**F26 | High | QR printing interpolates stored text into HTML.** `frontend/src/console/QrCodes.jsx:print`. `window.open` plus document.write inserts store.name into title/h1 without escaping in an inherited-origin popup. Security: markup can execute when an admin prints an editable store name; depends on editors/viewers. React escaping does not cover this path. No payload was stored/executed. Performance: no relevant benefit. Fix: textContent/DOM construction or context-aware escaping; validate interpolated styles and add regression coverage.

**F27 | Medium | User responses use a one-field denylist.** `core.py:ser`, `routes_auth.py:user_payload/register`, `routes_store.py:get_store`. ser strips password_hash but exposes arbitrary other fields; user_payload additionally removes google_sub. Impact: storage/API coupling and growing payloads. Security: future sensitive fields can leak; no verified raw login-token exposure here. Fix: role-specific response allowlists retaining caller-required id/role/Google-link/store membership.

**F28 | Medium | Source lacks complete production docs/header policy.** `server.py:FastAPI construction/middleware`, `vercel.json`. Docs/OpenAPI enabled and routed. nosniff/Referrer-Policy exist; no source HSTS/CSP/frame/Permissions-Policy. Platform may add headers. Security: hardening gap, not proof of compromise. Impact: minimal direct performance effect. Fix: disable/protect production docs, stage CSP report-only with Google/maps/fonts/media/payment allowances, HTTPS HSTS, deliberate embed exceptions and private no-store.

**F29 | High | Direct uploads trust metadata.** `routes_media.py:presign/confirm/_process`. Multipart uploads bound reads/decode/re-encode WebP in a threadpool. Direct path verifies ContentLength and declared ContentType, accepts client dimensions/thumb metadata, and does not validate actual image bytes. Signed PUT does not enforce declared size here. Impact: temporary oversized objects and blocking S3 in async routes. Security: non-image content can pass by declaring image MIME. Fix: quarantine and byte validation before publication, storage size controls, thumbnail validation, threadpool SDK calls. Check dimensions before img.load to reduce decode amplification; retain store-prefix checks.

**F30 | Medium | Payment verify lacks path-tenant order binding.** `routes_v3_super.py:rzp_verify/settle`. Path store is authorized, signature verified, then settlement looks up only order_id. It credits the order's actual store, so this is not a demonstrated arbitrary credit diversion and still requires valid signature. Security: supplied order should belong to authorized tenant. Impact: settlement marks paid before subscription/invoice writes; interruption can leave partial state. Fix: tenant-bind verify and make settlement transactional or durably resumable/idempotent; preserve signed webhook behavior.

**F31 | Medium | Guest private details/capabilities persist on device.** `Hospitality.jsx:VisitServiceProvider.saveContact`, receipt/visit storage; `Feedback.jsx:ticket storage`. Remember action saves guest contact PII to localStorage; receipts/visits use sessionStorage and feedback access keys use localStorage. Impact: convenience/retention. Security: stricter requested private-data policy conflicts with contact PII persistence, especially shared devices. Fix: remove contact PII persistence under requested policy, keep customer bootstrap in Query memory, define capability TTL/identity cleanup while preserving guest recovery. Recent public item IDs are lower-sensitivity preferences.

**F32 | Medium | Legacy permission checks differ.** `core.py:store_access/member_role/authorize/perm_allowed`, `routes_store.py:get_store/get_menu/analytics/stamps_overview`, `routes_v3_store.py:set_role`, hospitality staff endpoints. Membership/role guards exist; cooldown/review analytics have router-wide super-admin guards. Some legacy reads use membership/feature checks rather than action permissions. Staff view defaults and manager team policy differ from service-staff creation rules. Security: intended role matrix needed before declaring each discrepancy a vulnerability; no universal tenant bypass established. Impact: repeated membership reads. Fix: cross-store and per-module negative tests, then consistent role policy preserving legitimate manager workflows.

## Frontend and release findings

**F33 | Medium | Optional customer features share the store dependency graph.** `StoreView.jsx:imports` eagerly includes ReviewFlow/Explore/Hospitality; Hospitality imports auth/ServiceTracking and console/kit. Account/Rewards/Feedback and console routes already lazy. Store shared chunk measures 35.99 kB gzip; chart chunk 127.08 kB. Impact: optional code participates in store loading, exact transferred modules require waterfall. Security: no direct issue. Fix: lazy feature components/small shared primitives with stable fallbacks; do not assume chart chunk loads for guests merely because it exists.

**F34 | Low | Responsive image delivery is partial.** `Home.jsx:Hero/ItemCard`, `parts.jsx:Hero/InfoSection`, `Explore.jsx:Viewer/ItemView`, media variants. Heroes already prioritize fetching, rails/gallery lazy-load and uploader creates thumbs. Many renderers still use single full URLs without srcSet/sizes or complete lazy/decode policy. Impact depends on uploads/viewport. Security: keep URL/image validation. Fix: use variant metadata, responsive sizes, explicit dimensions/aspect boxes; measure LCP/CLS.

**F35 | Medium | Cache validation/purge is not coordinated.** `routes_public.py:bootstrap`, `server.py:cache middleware`, `vercel.json`, `frontend/public/sw.js`. Public bootstrap has max-age=15/SWR=60; private APIs default no-store. No ETag/revision/purge mechanism. SW correctly excludes APIs but caches unversioned same-origin asset URLs indefinitely within a cache version. Impact: stale images/content and repeated large payloads. Security: preserve private/capability exclusions; bound inactive-store staleness. Fix: public revision/ETag, tenant-aware CDN invalidation, hashed immutable assets and unversioned image update policy; verify Vercel responses.

**F36 | High for migration correctness | Driver migration is not import-only.** `core.py:client`, aggregate calls across routes, `review_cooldowns.py:cooldown_transaction`, `routes_v3_public.py:claim_offer`, `server.py:shutdown`, requirements/tests. Aggregation creation, session APIs, cursors, close and event-loop ownership need review. Impact: incomplete migration breaks aggregates broadly. Security: preserve transactions, atomic cooldowns and uniqueness. Fix: separate driver release with isolated replica-set integration tests and rollback. [MongoDB migration guide](https://www.mongodb.com/docs/languages/python/pymongo-driver/current/reference/migration/) documents AsyncMongoClient and compatibility requirements. [Current Motor repository](https://github.com/mongodb/motor) describes May 2025 deprecation, May 2026 end of life and critical fixes through May 2027; older docs use a different deprecation date. Migration is justified without relying on that label.

**F37 | Medium | Build migration must remain separate.** `frontend/package.json`, `craco.config.js`, `vercel.json`, process.env callers. CRA/CRACO and dependency resolutions support a successful baseline build. SWR is declared but source search found no runtime SWR use. Impact: tooling complexity; unused declarations do not prove bundle overhead. Security: build/pip checks do not replace advisory review. Fix: prune verified unused packages and prepare independent Vite release covering aliases/env/proxy/routes/tests/assets/auth/Vercel. Do not combine driver/session/build releases.

## Current architecture

```mermaid
flowchart TD
  Entry[QR code or custom domain] --> Resolve[QR or host resolution]
  Resolve --> Query[Shared public-store Query]
  Query --> Bootstrap[Large public bootstrap]
  Bootstrap --> Reads[Store and sequential feature reads]
  Reads --> DB[(Atlas through Motor)]
  Query --> Provider[ServiceProvider]
  Provider --> Me[auth me]
  Me -->|guest 401| Refresh[auth refresh]
  Me --> Render[Auth resolves then public render]
  Refresh --> Render
  Render --> Tabs[Customer tabs]
  Tabs --> Private[Separate private APIs and non-identity keys]
  Tabs --> Updates[Intervals plus SSE snapshots]
  Private --> DB
  Updates --> DB
  Console[Console local AuthProvider] --> Me
  Startup[Each process startup] --> Maintenance[Indexes seed and backfills]
  Maintenance --> DB
```

## Recommended architecture

```mermaid
flowchart TD
  Entry[QR slug or verified host] --> Public[Compact public bootstrap]
  Public --> CDN[Public revision and CDN validation]
  CDN --> Shell[Immediate public storefront]
  Shell --> Features[Lazy feature queries and cursor pages]
  Shell --> Session[Optional background session]
  Session -->|customer| Customer[Private customer bootstrap]
  Session -->|anonymous| Guest[Public browsing continues]
  Customer --> Memory[Query memory keyed by store and customer]
  Public --> API[Existing FastAPI]
  Features --> API
  Customer --> API
  API --> DB[(Atlas validated indexes and bounded pools)]
  Active[Active order or booking] --> Updates[One update path with fallback]
  Updates --> API
  Ops[Leased checkpointed maintenance CLI] --> DB
```

## Proposed API changes

These are proposals; no endpoint contract has changed. Retain existing routes during caller migration.

| Endpoint | Payload and callers |
| --- | --- |
| GET `/api/public/stores/{slug}/bootstrap` | Identity/branding/features/navigation/home structure/languages/revision and bounded initial content; StorePage/embedded pages |
| GET `/api/public/bootstrap?host=...` | Same schema after approved-domain resolution; host-keyed caching |
| GET `/api/public/stores/{slug}/catalogs` | Cursor/limit catalog summaries; Home/Explore |
| GET `/api/public/stores/{slug}/items` | Tenant/category/catalog/search filters, stable cursor/limit; Explore/home rails |
| GET `/api/public/stores/{slug}/items/{id}` | Active public item allowlist; deep links/ItemView |
| GET `/api/public/stores/{slug}/offers` | Active public cards; private eligibility separate; Home/Rewards |
| GET `/api/public/stores/{slug}/review-topics` | Public labels/languages; ReviewFlow |
| GET `/api/auth/session` | Anonymous success or safe identity; protected me contract retained |
| GET `/api/customer/stores/{slug}/bootstrap` | Authenticated profile summary/preferences/bounded favorites/loyalty/relevant bookings/notification summary; store+customer Query key |
| GET `/api/auth/sessions`, DELETE `/api/auth/sessions/{id}` | Safe owned-session metadata/revocation |
| Existing refresh/logout/password routes | Rotation/revocation with compatible success responses and legacy-session transition |
| GET `/api/ready` | Bounded DB readiness without internals |

Keep large histories/favorites/bookings independently paginated. Existing notifications/passport have global semantics; preserve them while adding store-specific summaries. Never cache every route under `/public` as public: many require authentication or bearer capabilities.

## Database optimization plan

1. Capture query shapes, cardinality, response bytes and warm/cold timings using isolated staging/synthetic data. Explain actual aggregate commands where cursor explain is unavailable. Record nReturned, keys/docs examined, winning plans, execution time and spills.
2. Explain bootstrap/feature sorts, review scope branches and cooldown lookup, customer histories and stream revision snapshots. Candidate menu compounds include `(store_id, active, sort, _id)` and category/catalog-specific variants; add only when evidence supports them. Customer-history indexes must match actual customer/store/sort filters.
3. Preserve review hashes, cooldown ownership, memberships, service idempotency, accounting uniqueness and TTL definitions. Avoid compounds containing multiple arrays blindly; verify Atlas actually has expected indexes.
4. Add canonical tag keys without replacing original display tags. Incremental backfill, dual reads and normalization equivalence tests precede indexed tag reads.
5. Batch list reads/group counts; use bounded gather for independent work. Keep transactional balance/cooldown rules atomic.
6. Provide additive maintenance CLI with dry-run, lease, checkpoints, failure records and schema/index verification. Existing destructive reset scripts are not this command and must not be invoked.
7. Size pools/timeouts from Atlas capacity and active instances, not business count alone; monitor connections and leave headroom.
8. Stage AsyncMongoClient conversion separately. Review every aggregate, session, cursor, transaction, bulk write and close; run isolated replica-set contention/rollback tests before rollout.

## Authentication and security plan

1. Correct recovery origin and QR print escaping in a small urgent patch with mocked-email/markup regression tests.
2. Validate production secrets/cookies/origins/proxy/docs settings without logging values. Verified custom domains need matching CORS and cache treatment.
3. Persist hashed refresh credentials, user/session/family IDs, expiry TTL, consumed/revoked state. Rotate atomically; test concurrent legitimate refresh before reuse revocation. Add owned-session revoke and logout revoke.
4. Preserve Google verification/linking, token_version password invalidation and active checks. Define legacy refresh cutoff/version transition; do not indefinitely retain stateless replayable credentials.
5. Centralize frontend session state, cancel/purge private queries on every user/role transition, guard late responses and keep public content visible.
6. Enforce cookie Origin/CSRF without breaking signed Razorpay webhooks, OAuth callbacks or approved bearer integrations. Test missing/null/wrong scheme/port/sibling/custom origins.
7. Add response allowlists, byte-validated uploads and per-module permission tests, including exports, billing, staff grants and stream revocation.
8. Stage CSP report-only and verify deployed HSTS/framing/private-cache policies while preserving intended embeds, maps, sign-in and payments.

## Implementation priorities and gates

| Phase | Priority | Work and required checks |
| --- | --- | --- |
| 1 | High | Immediate public render, optional auth, identity safety. Pending/failed auth cannot hide shell; anonymous check cannot refresh; checkout remains customer-only. Replace Hospitality test that currently requires the blocker. |
| 2 | High | Compact bootstrap/features/private Query boundary. Migrate all embedded/preview/deep-link callers; verify cursors, repeated-tab reuse and private CDN exclusion. |
| 3 | High | Batches, maintenance command, minimal startup, instrumentation. Preserve indexes/reset fence; test concurrent/rerunnable maintenance and explain query plans. |
| 4 | Critical/High | Recovery/print, refresh sessions, CSRF/origins, uploads and authorization. Test replay/logout/password/concurrent refresh/Google/custom domains and tenant negatives. Urgent exposed recovery/print fixes should precede routine performance work. |
| 5 | High | PyMongo Async and review scaling. Isolated replica-set aggregate/cursor/session/transaction/cooldown/tag tests required; no deployment before success. |
| 6a | Medium | Lazy customer features and responsive images in CRA. Preserve UI; compare build transfer/waterfall and measured vitals. |
| 6b | Medium | Independent Vite release with environment/alias/proxy/route/assets/SW/auth/payment checks and rollback. |

After each phase: exact changed files, tests, API/frontend compatibility, measured changes and remaining issues. No commits, pushes or deployments without explicit authorization.

## Compatibility and operational risks

- Bootstrap arrays power Home/Explore/ItemView/ReviewFlow/Rewards, checkout, preview, shared collection and embedded flows. Removing them before caller migration removes functionality.
- HttpOnly cookie visibility cannot establish frontend session state. Use a safe hint/probe, never readable access/refresh tokens.
- Preserve guest-to-customer cart/receipt migration while resetting private state on logout/account switches. Retain final customer-only checkout enforcement.
- Session migration can sign users out; define the legacy transition. Cancelled/late private responses must not restore old data.
- Public responses must be identity independent and hostname aware. Domain remaps, disabled stores and feature changes need bounded invalidation. Capability/private endpoints remain no-store.
- Stream optimization must preserve session expiry and permission revocation; validate Vercel duration/compression/disconnect behavior.
- Exact remaining-review counts, random selection, global/industry assignments, exclusions and cooldown rules are business behavior. Approximation or biased sampling is not a transparent optimization.
- Async driver clients require appropriate event-loop ownership. Reusing one client across test loops can invalidate otherwise useful tests.
- Vercel build uses CI=false while the local baseline passed with CI=true; preserve deployment configuration until separately reviewed.

## Verification still required

| Area | Evidence needed |
| --- | --- |
| Initial guest load | Slug/QR/custom host, slow network/API, pending/failed session, public paint before auth and actual request waterfall/count |
| Returning/authenticated | Cache reuse, session restoration, logout/account/role switches, late-response races |
| Features | Large catalog/deep links, offers, multilingual reviews/dictation, stamps/loyalty, bookings, feedback, checkout, receipts/payment compatibility |
| Isolation | Two businesses, unrelated store/customer IDs, staff grants, manager policy, super-admin and stream revocation |
| Frontend performance | DevTools/Lighthouse/field vitals; LCP <=2.5 seconds, INP <200 ms, CLS <0.1 are targets, not achieved results |
| Backend performance | p50/p95/p99 bootstrap/auth/query times, cold/warm timings, errors/bytes/connections/instance concurrency |
| Database | Representative large libraries/catalogs, executionStats, deployed index inventory and replica-set transaction/concurrency tests |
| Infrastructure | Actual CORS/preflight/headers, proxy sanitation, edge limits, custom domains, stream lifetime and least privilege |

The full backend integration suite includes HTTP tests that mutate the configured service and requires credentials and an explicitly isolated target. It was not run against an unknown/production service. Opt-in cooldown DB tests use a generated temporary database and remain required for driver/review changes.

## Local implementation log 4 December 2026

This append-only log supersedes the original audit's initial implementation status. The findings and recommendations above remain intact. Source changes are local; no commit, push, merge or deployment has been made. No production database was used for implementation testing.

### Phase 1 Customer panel and authentication

Implemented immediate public rendering while optional identity resolves. Added the anonymous-success session probe, shared Query-backed console/customer identity, customer/store-specific private keys, cancellation and private cache cleanup, cross-tab identity notifications, scoped polling and direct consumption of SSE snapshots. Checkout still requires a customer account on the backend. Streams pause in hidden customer tabs; multi-page tracking retains authoritative refetching when one snapshot cannot reconcile the loaded history.

Modified: `backend/routes_auth.py`; `frontend/src/index.js`; `frontend/src/lib/api.js`, `auth.jsx`; `frontend/src/pages/Login.jsx`, `Login.test.jsx`; storefront `hooks.js`, `Hospitality.jsx`, `ServiceTracking.jsx`, `AccountView.jsx`, `Rewards.jsx`, `Feedback.jsx`, `StampSection.jsx`, `Hospitality.test.jsx`, `AccountView.logout.test.jsx`.

New API: GET `/api/auth/session` returns null for an anonymous visit without querying users or initiating refresh. Existing protected `/api/auth/me` remains available.

Initial verification: 218 frontend tests; 67 backend tests plus 17 subtests; three new optional-session tests; production CRA build. New guest/account-switch assertions subsequently increased frontend coverage. The Hospitality assertion that required the blocking skeleton was replaced with a public-content-visible assertion.

### Phase 2 Public and private APIs and database reads

Added compact public bootstrap with explicit public projections, bounded homepage content, content ETags/304 responses and short public CDN cache policy. Added verified-host bootstrap without a separate host-to-slug waterfall. Added feature APIs with bounded, filter-bound cursors, stable ordering and database-side filtering. Live storefront callers now use compact data and lazy feature requests; legacy bootstrap remains for compatibility. Preferences and loyalty share private customer bootstrap in Query memory. Public/configuration and private-summary mutations invalidate their shared queries.

New: `backend/routes_bootstrap.py`, `backend/tests/test_bootstrap_api.py`, `frontend/src/storefront/featureQueries.js`. Modified StorePage, Explore, ReviewFlow, Rewards, Hospitality, Home, hooks, and public/admin route modules.

New APIs:

- GET `/api/public/stores/{slug}/bootstrap`
- GET `/api/public/bootstrap?host=...`
- GET `/api/public/stores/{slug}/features/{feature}` for items, catalogs, categories, topics and offers; cursor/limit and item filters
- GET `/api/public/stores/{slug}/items/{item_id}`
- GET `/api/customer/stores/{slug}/bootstrap` with authenticated, store/customer-scoped bounded summaries

Old endpoint response fields were not removed. Embedded/legacy callers can continue using their existing contracts. Main storefront feature pages now support pagination instead of silently relying on the first 500 menu items. Guest cart lines retain public item snapshots so deep-linked or later-page items remain usable in checkout; final prices and availability are revalidated by the backend.

Removed N+1 network round trips from catalog/offer counts, checkout item/catalog pricing and customer passport assembly. Independent bootstrap/private reads run concurrently. Review candidate documents are projected before cooldown lookup, and a store-specific cooldown join is bounded to its unique ownership record. Exact remaining count, random sample and atomic copy-time cooldown checks remain.

Phase verification: 220 frontend tests and CRA build; 42 backend tests plus four subtests initially passed, with database suites initially skipped. Later replica-set runs below exercised those database paths successfully. Added real cross-business pricing/passport tests and a many-line checkout test proving one item and one catalog read.

### Phase 3 Startup and runtime operation

New: `backend/runtime_config.py`, `backend/maintenance.py`, `backend/tests/test_runtime_maintenance.py`. Modified core, server and index definitions.

Runtime startup validates configuration and records module-ready time; it does not seed, create indexes, backfill stores or migrate cooldown history. `python backend/maintenance.py` prints a plan only. `--apply` explicitly runs additive index/code/cooldown/tag work, guarded by a renewable ownership lease and versioned checkpoints; `--seed` separately opts into the old seeding workflow. Reset fencing remains active on ordinary API traffic.

Added GET `/api/ready`, with a two-second DB ping bound and a non-sensitive 503 response on failure. Added Server-Timing for application duration, safe slow-command logs that omit command bodies, and validated pool/connection/selection/socket/wait-queue budgets. Pool default is 10 per process, configurable through MONGO_MAX_POOL_SIZE; this is a conservative starting budget, not a production capacity claim.

Verification: 26 backend tests plus two subtests; 36 relevant frontend tests; CRA production build. The real maintenance command was also run twice against the synthetic local fixture: completed checkpoints prevented repeated work. It was never run against the configured application database.

### Phase 4 Security

New: `backend/auth_sessions.py`, `backend/security_policy.py`, `backend/tests/test_security_upgrade.py`; frontend `lib/html.js`, `html.test.js`, `sessionCache.js`, `queryInvalidation.js`, `queryInvalidation.test.js`, `guestStorage.js`, `guestStorage.test.js`, and `hooks/usePageVisible.js`. Modified auth/core/server/media/billing/seed, QrCodes, customer identity and privacy paths, HTML/font handling and local Vercel header configuration.

Recovery links now use approved configured or verified tenant origins with HTML escaping. QR print text is escaped and print colors validated. User responses use an explicit field allowlist. Refresh credentials are stored as hashes with signed claims and revocable session-family records, rotate atomically, and detect reuse. A five-second overlap can return the same unused successor for concurrent tab refresh; it cannot create a second token branch. Access tokens expire after 15 minutes. Logout and individual session revocation invalidate session-bound access as well as refresh. Password changes/reset invalidate token versions and revoke session families. Google identity verification and linking remain.

Added GET `/api/auth/sessions` and DELETE `/api/auth/sessions/{session_id}`. Legacy stateless refresh credentials require a new sign-in; existing access credentials retain their original expiry/version validation during transition.

Cookie mutations require an exact approved Origin, serving as the CSRF origin defense. Missing/null/unapproved origins are rejected. Signed webhooks and bearer-only requests without auth cookies remain independent. Dynamic CORS permits configured origins and verified HTTPS customer domains, without wildcard credentialed access. Production startup rejects weak/missing secrets, insecure auth-cookie configuration and wildcard/invalid production origin configuration. Production docs/OpenAPI are disabled. Proxy headers are trusted only through configured CIDRs, or the sanitized Vercel header while VERCEL=1; see [Vercel request headers](https://vercel.com/docs/headers/request-headers).

Direct uploads are downloaded with a byte bound, decoded, re-encoded and checked before confirmation, including thumbnails. Dimensions come from decoded bytes. Payment verification binds its signed order to the authorized path store. Cookie/private endpoints remain no-store. Security/static headers are prepared locally; payment and microphone permissions preserve Razorpay and dictation. CSP is report-only pending a deployed external-origin review.

Guest contact details and feedback capabilities use tab storage. Legacy persistent entries are migrated into the current tab, preserving active guest conversations while removing their long-term localStorage retention. Public recent-item IDs and a non-sensitive cross-tab session-change nonce remain local preferences; JWTs are HttpOnly.

Verification: initial 221 frontend tests, CRA build and 52 backend tests passed; eight DB cases were initially skipped and subsequently exercised in the real replica-set suite. New security coverage includes reset origins, print escaping, forged image bytes, session overlap/reuse/logout/password revocation, Google sign-in with provider verification mocked, exact origins/CSRF, proxy spoofing and cross-tab cache isolation. No recovery email or external payment was sent.

### Phase 5 PyMongo Async and review library

New: `backend/mongo_driver.py`, `backend/tests/test_session_database.py`. Modified aggregate call sites in public/store/super/hospitality/media-related consumers, cooldown/review analytics helpers and customer directory; session/transaction/shutdown call sites; three real DB integration suites now instantiate and close PyMongo Async clients correctly.

Default runtime driver is `pymongo_async`. `MONGO_DRIVER=motor` is the explicit staged rollback path; the Motor dependency is retained for that window. Aggregate/session/context/close creation differences are isolated in a small driver boundary; query pipelines and native result types remain native. PyMongo is already pinned in the runtime requirements. [MongoDB migration guidance](https://www.mongodb.com/docs/languages/python/pymongo-driver/current/reference/migration/) and installed method signatures were checked.

New/manual/CSV template writes store additive canonical tag keys and their source tags. Controlled maintenance can backfill these in batches. Matching uses the canonical path only when the source still equals the display tags; untouched or externally edited rows use the exact legacy normalization fallback. Display tags, assignment/exclusion rules, language restrictions, exact counts and copy-time ownership/cooldowns remain intact. Added real equivalence tests for legacy, canonical and stale canonical rows.

The existing localhost MongoDB was standalone, so a separate temporary replica set was started on localhost port 27019 with a fresh ignored workspace directory. It did not reconfigure or touch the existing server. Fresh generated test databases exercised transactions, aggregates, unique cooldown ownership, concurrent use, tenant isolation, offer accounting, session rotation and rollback behavior. Initial real driver suite: 92 passed. Subsequent review/driver selection: 81 passed. Final broad backend result is recorded below.

### Phase 6 Bundles images and separate Vite preparation

Modified StoreView, Explore, Home, frontend entry/CSS/public HTML, package.json/yarn.lock and .gitignore. New `storefront/imageDelivery.js`, `imageDelivery.test.js`. Review and Explore/item views are independent lazy components. Navigation callbacks are stable. Item cards use real thumbnail/full-width metadata when available; legacy image URLs remain compatible. External font stylesheets no longer block initial rendering, while the same font families remain configured. Verified-unused SWR was removed from the main dependency manifest and lock entry.

Vite is isolated under `frontend/vite-stage/` with pinned tooling, its own package lock, HTML and configuration. It reuses source, aliases, public assets, Tailwind/PostCSS and REACT_APP environment conventions. JSX in existing .js files is supported. Its output is ignored under `frontend/build-vite/`. Both its production build and the existing CRA production build passed. Vercel's production service/build command still uses CRA. The staged Vite build reports a large administrative Engage chunk; it has not been selected for a production release.

## Measured local verification

Fixture: 240 menu items and 5,000 review templates in a generated disposable local database. HTTP samples are ten warm requests on localhost; they do not predict Atlas/Vercel latency.

| Measurement | Legacy or before | Compact or after |
| --- | --- | --- |
| Bootstrap menu items | 240 | 8 |
| Decoded bootstrap JSON bytes | 82,582 | 4,064 |
| Compressed response bytes | 3,921 | 904 |
| Warm HTTP median | 51.33 ms | 22.71 ms |
| Menu query keys/documents examined | 240 / 240 | 8 / 8 |
| Menu plan | SORT + FETCH + IXSCAN | LIMIT + FETCH + IXSCAN |
| ETag conditional request | No validation path in legacy bootstrap | 304 verified |
| Shared bootstrap across guest tab switches | Original audit did not measure | One request verified |
| Anonymous refresh and empty tracking requests | Original audit identified refresh cascade | Zero verified before sign-in |

The menu index `(store_id, active, sort, _id)` named public_store_items was added to maintenance only after executionStats verified the filter/sort and reduction above. Lifecycle TTL/session indexes are security requirements; no speculative review-tag compound was added.

Browser verification used a mobile Chromium viewport and the built app against the local fixture. Optional session response was held for five seconds: public content appeared while it remained pending. Before removing render-blocking external font CSS, one local run showed 4,383 ms to visible storefront. A subsequent run showed 1,221 ms, LCP 800 ms and CLS 0.001113. These are individual local runs with different runtime/network conditions, not a statistically controlled speedup claim or production Core Web Vitals guarantee.

Verified in the browser: slug and QR landing, QR table context, one-step custom-domain bootstrap, repeated customer tabs, 24 then 48 menu items, database search, an item beyond the first page, topic-based review generation, anonymous loyalty, private preferences, logout across two tabs, account switching without previous preferences, authenticated checkout with server price and booking submission. No page errors were observed. Real Google provider interaction and Razorpay settlement were not exercised against live services.

## Rollout requirements and remaining verification

- No rollout has been performed. Review these local changes before separately authorizing any deployment.
- Before an authorized deployment, run the explicit additive maintenance command against the chosen backed-up environment and verify its index/checkpoint output. Do not run destructive reset scripts. The new runtime deliberately does not provision missing production schema automatically.
- Configure a strong JWT_SECRET, approved HTTPS CORS_ORIGINS and PUBLIC_APP_ORIGIN (or FRONTEND_URL), plus Secure cookies in production. Explicitly approve preview origins when testing a preview deployment. Non-Vercel proxies need TRUSTED_PROXY_CIDRS; Vercel uses its runtime-only sanitized edge header.
- Existing stateless refresh cookies require one new login. Keep the Motor dependency/rollback selection for the staging window; remove it in a separate release after Atlas validation.
- Production-specific Atlas pool/connection pressure, real cold starts, error percentiles, CDN invalidation behavior, custom domain SSL, edge firewall/rate rules and actual production headers remain to be verified. Application configuration is local; no edge account settings were changed.
- Public CDN staleness is bounded by the declared TTL/SWR policy. Frontend mutations invalidate Query data, but this is not a claim of immediate remote CDN purge.
- Legacy bootstrap/embedded integrations remain available and retain their historical data caps. Cursor feature APIs are the live storefront path. Very large administrative bulk cooldown/campaign/export workflows still merit dedicated workload profiling; moving them outside runtime startup does not prove unlimited scale.
- CSP remains report-only until approved third-party origins are reviewed on a deployed preview. No production LCP, INP, CLS or 100-200-business load guarantee is asserted.
- Existing dependency/framework deprecation notices, the existing dialog-description test warning and the staged Vite administrative chunk warning remain. No test failure is being hidden by CI=false.


## Final local implementation verification

All six implementation phases above have source changes in the working tree. No commit, push, merge or deployment was performed. No environment file was modified. This existing audit was appended; its original findings remain intact.

Final frontend suite: **40 suites, 231 tests passed**, no snapshots. Final broad isolated backend suite: **242 passed and 17 subtests passed**, with no skipped tests in that selection. Modules that call an externally running HTTP service were excluded from that isolated selection; the actual locally running API was exercised separately by the browser scenarios above. Deprecation notices remain. The final normal CRA production build compiled successfully with CI=true (main gzip 111.22 kB). The separate staged Vite production build passed (entry gzip 108.85 kB); its administrative Engage chunk remains 567.57 kB uncompressed and triggers the documented size warning.

The final browser rerun after all frontend changes showed public content in **745 ms** with optional authentication held for five seconds, LCP **764 ms**, CLS **0.001113**, one shared guest bootstrap, zero anonymous refresh/tracking requests and zero auth requests for a reviews-only store. All listed checkout, booking, review, pagination, search, deep item, QR, custom-domain and cross-tab identity scenarios passed without browser errors. These remain local synthetic measurements, with no production guarantee.

Final refinements include cross-tab refresh serialization through Web Locks when available, bounded retry for an in-progress refresh rotation, an anonymous session probe before renewal, and six frontend tests covering these renewal paths and Google link/unlink. Review-only public stores skip identity resolution entirely. Google verification runs in a worker thread. A real database race test verified concurrent refresh does not fork session tokens or revoke a valid family.

The generated browser fixture database was dropped after verification. The task-owned API, static server and separate port-27019 replica set were stopped. The pre-existing port-27017 MongoDB was not altered. Ignored local screenshots/logs/builds are not source artifacts. Final git diff --check passed (only Windows line-ending normalization notices).

### Exact final source inventory

Modified tracked files:

- `.gitignore`
- `backend/core.py`
- `backend/review_cooldowns.py`
- `backend/routes_auth.py`
- `backend/routes_cooldowns.py`
- `backend/routes_hospitality.py`
- `backend/routes_media.py`
- `backend/routes_public.py`
- `backend/routes_review_analytics.py`
- `backend/routes_store.py`
- `backend/routes_super.py`
- `backend/routes_v3_public.py`
- `backend/routes_v3_store.py`
- `backend/routes_v3_super.py`
- `backend/seed.py`
- `backend/server.py`
- `backend/store_customers.py`
- `backend/tests/test_hospitality.py`
- `backend/tests/test_offer_account_controls.py`
- `backend/tests/test_review_analytics.py`
- `backend/tests/test_review_cooldowns.py`
- `frontend/package.json`
- `frontend/public/index.html`
- `frontend/src/console/QrCodes.jsx`
- `frontend/src/index.css`
- `frontend/src/index.js`
- `frontend/src/lib/api.js`
- `frontend/src/lib/auth.jsx`
- `frontend/src/pages/Login.jsx`
- `frontend/src/pages/Login.test.jsx`
- `frontend/src/pages/StorePage.jsx`
- `frontend/src/storefront/AccountView.jsx`
- `frontend/src/storefront/AccountView.logout.test.jsx`
- `frontend/src/storefront/Explore.jsx`
- `frontend/src/storefront/Feedback.jsx`
- `frontend/src/storefront/Home.jsx`
- `frontend/src/storefront/Hospitality.jsx`
- `frontend/src/storefront/Hospitality.test.jsx`
- `frontend/src/storefront/ReviewFlow.jsx`
- `frontend/src/storefront/Rewards.jsx`
- `frontend/src/storefront/ServiceTracking.jsx`
- `frontend/src/storefront/StampSection.jsx`
- `frontend/src/storefront/StoreView.jsx`
- `frontend/src/storefront/hooks.js`
- `frontend/yarn.lock`
- `vercel.json`

New source/test/staging files:

- `backend/auth_sessions.py`
- `backend/maintenance.py`
- `backend/mongo_driver.py`
- `backend/routes_bootstrap.py`
- `backend/runtime_config.py`
- `backend/security_policy.py`
- `backend/tests/test_bootstrap_api.py`
- `backend/tests/test_optional_session.py`
- `backend/tests/test_runtime_maintenance.py`
- `backend/tests/test_security_upgrade.py`
- `backend/tests/test_session_database.py`
- `frontend/src/hooks/usePageVisible.js`
- `frontend/src/lib/api.session.test.js`
- `frontend/src/lib/guestStorage.js`
- `frontend/src/lib/guestStorage.test.js`
- `frontend/src/lib/html.js`
- `frontend/src/lib/html.test.js`
- `frontend/src/lib/queryInvalidation.js`
- `frontend/src/lib/queryInvalidation.test.js`
- `frontend/src/lib/sessionCache.js`
- `frontend/src/storefront/featureQueries.js`
- `frontend/src/storefront/imageDelivery.js`
- `frontend/src/storefront/imageDelivery.test.js`
- `frontend/vite-stage/index.html`
- `frontend/vite-stage/package-lock.json`
- `frontend/vite-stage/package.json`
- `frontend/vite-stage/vite.config.mjs`

Documentation updated: this existing audit only. Migration and deployment requirements remain as listed above; no production migration has been executed.


## Final production readiness ? 4 December 2026

**Decision: PASS for the executed deployment-independent local gate.** Release remains conditional on the manual actions below and future deployment verification. No critical/high finding remains in the executed code regressions or dependency scans; this is a scoped result, not a guarantee about untested production infrastructure or all future vulnerabilities. No commit, push, merge, deployment, production migration, live financial transaction or real-customer test was performed.

### PASS ? fixes made in actual source during this stabilization phase

- Billing settlement previously marked an order paid before saving its subscription/invoice. A failed later write could prevent retry. The paid marker, subscription extension, invoice and invoice counter now commit in one MongoDB transaction, with driver transaction retry support. Real database fault injection proved rollback; repeated signed verification and a mocked webhook proved exactly one invoice and one extension.
- Signed malformed Razorpay webhook JSON/structures now return a controlled 400 rather than an unhandled exception.
- Recovery email delivery now checks provider status. Failed delivery removes the unsent reset credential and returns the same generic response, preserving account-enumeration protection. Reset for a deleted/disabled user returns a controlled error. Mocked successful email delivery, single-use reset, new-password login and failed delivery were exercised.
- Production startup rejects the documented placeholder JWT secret and invalid explicitly configured recovery origins, even when another CORS origin is valid. Secure/HttpOnly/SameSite cookies, lockout and rate-limit TTL were exercised.
- Database exceptions now return a generic no-store 503 with Retry-After, without driver connection/command details in logs. Access logging removes query strings and receipt capability tokens; outbound HTTP INFO URL logging is suppressed. Unit tests verified redaction and repeat-safe configuration.
- Private browser environment names now fail both CRA and staged Vite builds before their values can enter JavaScript. Public backend URLs and Google client identifiers remain supported. Six tests cover allowed configuration and rejection without revealing values.
- Added safe backend/frontend .env.example files and Git exceptions for examples. Local populated .env files were preserved and remain ignored/untracked. The source packaging tool uses Git-visible files, excludes private/local/generated artifacts and rejects copied private environment values without printing them. ZIP entries and generated JS/maps were inspected programmatically.
- Dependency scans found advisories in existing pins. Targeted fixes updated FastAPI/Starlette together, Pillow, PyMongo and dnspython, plus Zod with its compatible resolver, React Router, and affected frontend transitive tooling. Both builds and all regressions passed after remediation. Vite remains separate; production build selection is unchanged.

Advisory/release references used when selecting fixes: [FastAPI release notes](https://fastapi.tiangolo.com/release-notes/), [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), [React Router advisory](https://github.com/advisories/GHSA-qhgm-jj2j-75wj), [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [websocket-driver advisory](https://github.com/advisories/GHSA-j7r2-xppq-m353). Audit output for the other targeted fixes was checked locally; no unrelated bulk upgrade was performed.

### PASS ? executed verification

| Area | Executed result |
| --- | --- |
| Frontend regressions | 41 suites, **237 tests passed**, CI=true; no snapshots |
| Backend isolated regressions | 25 modules, **265 tests and 52 subtests passed**, no skips in this selection; eight framework deprecation warnings |
| Extra package recheck | 10 distribution security tests passed after strengthening short-credential matching |
| Business-admin browser | **15 screens passed**: dashboard, profile/settings, menu, catalogs, reviews, insights, customers, bookings, offers, stamps, team, QR, billing, orders, feedback; real login/logout |
| Super-admin browser | **14 screens passed**: dashboard, stores, customers, control, plans, topics, review analytics, cooldowns, usage, categories, stamps, audit, settings, account; real login/logout |
| Console API/page errors | Zero failed API responses or browser page errors during those screen visits |
| Customer browser | Anonymous and reviews-only entry, QR/table context, lazy features, review generation, language selection, rewards/stamps view, pagination 24?48, database search, deep item, registration, private prefs, cross-tab logout/account switching, checkout, receipt status, bookings and feedback passed |
| Optional failure/image checks | Forced auth 503 still rendered public content. Slow image responses held five seconds plus failed auth still allowed public content in **752 ms**; this check intercepted every API to localhost and sent no external requests |
| Auth/security regressions | Refresh rotation/overlap/reuse, server-side revocation, password reset/change, session ownership, mocked Google login, CSRF, exact CORS origins, proxy spoofing, allowlisted user fields, QR HTML escaping and forged image rejection passed |
| Integrations | Razorpay signed verification/webhook and retry/idempotency, Resend success/failure, full multipart R2 upload/re-encoding/forgery rejection, Google Business token refresh/review sync, Google identity and direct AI provider tests used mocks; no live payment/email/upload/Google API action |
| CRA production build | Compiled successfully with CI=true; main gzip **111.23 kB**; final output restored using normal existing environment configuration |
| Separate Vite build | Passed; entry gzip **108.85 kB**; production build path remains CRA |
| Dependency consistency | pip check: no broken requirements; Yarn install/lock refresh completed |
| Dependency security | pip-audit runtime requirements: zero known vulnerabilities; Yarn audit: zero at every severity; staged Vite npm audit: zero |
| Source and generated browser files | Source ZIP excludes private env files, includes placeholder examples, and passed copied-secret checks; **91 JS/map files** passed local private-value comparison |
| Local production profile | Startup, health 200, readiness 200, docs/OpenAPI 404, HSTS/nosniff/CORS passed using synthetic HTTPS configuration; missing/weak/placeholder-secret startup rejected |
| Startup/maintenance | Runtime startup does not provision/seed/backfill. CLI dry-run executed without --apply. Explicit provisioning ran twice only on generated isolated data; four versioned checkpoints remained complete |
| Database | Separate localhost:27019 replica set; real transactions/rollback, cooldown concurrency, tenant isolation, pagination, aggregates and Motor rollback query checked; existing localhost:27017 untouched |
| Index metadata | Fixture verified 53 collections, 160 indexes, 29 explicit unique indexes and six TTL indexes, including refresh/session/reset/rate-limit expiry and tenant menu ordering; _id indexes provide additional implicit uniqueness |
| Source diff | Reviewed changes and git diff --check passed; Windows line-ending normalization notices only |

The backend selection excludes legacy suites importing requests, which expect a separately provisioned shared HTTP server and historical fixtures. Their current user journeys were exercised through the real local API/browser and the new full-middleware isolated suite instead. The count above does not claim those legacy shared-server suites ran. Console browser visits verify loading, requests and navigation; detailed write/permission/transaction behavior is covered by backend regressions and existing frontend component tests, not a claim of clicking every possible control.

### PASS ? measured current customer performance

Synthetic fixture: 240 menu items and 5,000 review templates. Local mobile Chromium viewport, built frontend and a separate local database. These are individual runs/warm samples, not controlled production comparisons.

| Measurement | Current local result |
| --- | --- |
| Public storefront visible with auth held five seconds | **459 ms**, while auth remained pending |
| LCP / CLS for that run | **468 ms / 0** |
| Bootstrap HTTP samples | **15**, median **6.78 ms**, range **6.02?48.57 ms** |
| Current decoded compact JSON | **4,837 bytes**; fixture differs from prior measurements, so no new percentage improvement is claimed |
| Customer journey API requests/responses | **91 requests / 90 responses**, zero HTTP errors in the main run; one request still pending when sampled |
| Repeated guest tab switches | One shared bootstrap total; zero guest refresh/empty-tracking requests |
| Reviews-only storefront | Zero auth requests |
| Indexed initial menu query | **3 ms** executionStats; eight keys/eight documents examined, eight returned |
| Optional failure scenario | Deliberately forced auth 503 handled without blocking; kept separate from the main-run zero error rate |

### FAIL ? unresolved blockers found in this phase

None remain in the executed local scope. Initially detected dependency advisories and implementation bugs were fixed and rechecked. Production approval is not implied by this result.

### DEFERRED ? explicit scope exclusions

Vercel preview/production endpoints, deployment/build hosting behavior, production smoke tests, custom-domain DNS, SSL and routing verification. Their existing implementation, routes, middleware, support and configuration were preserved. No Vercel or custom-domain setting was removed or disabled. Previous historical custom-domain results elsewhere in this audit do not count as execution in this phase.

### MANUAL ACTION REQUIRED ? before a controlled production release

1. Rotate/revoke potentially exposed credential categories from the previously populated project archive: database credentials; JWT signing secret; administrator/demo passwords that were shared; Razorpay API secret/webhook secret; R2 access credentials; Cloudflare API token; Resend API key; Google OAuth client secret; OpenAI API key; cron/webhook bearer secret. Rotate whichever categories were populated or shared. Public OAuth client IDs and frontend API URLs are not secrets. No provider credential was rotated by this task. Review old archives/backups and account audit logs without distributing them again.
2. Configure production ENVIRONMENT, a newly generated strong JWT_SECRET, exact HTTPS CORS_ORIGINS and PUBLIC_APP_ORIGIN (or FRONTEND_URL), Secure cookies, the chosen MONGO_URL/DB_NAME and a MongoDB replica set/Atlas transaction-capable topology. Python **3.12** was tested; patched FastAPI/Pillow require Python **3.11+**. Set optional provider values only for enabled integrations. Configure TRUSTED_PROXY_CIDRS only for actual non-Vercel proxies.
3. Review a backup and the intended target before separately authorizing production maintenance. Run the dry-run first, then the additive --apply command only when authorized. Check indexes and checkpoint output. Runtime does not create a super admin automatically. Never run reset scripts as a release step.
4. Plan one sign-in for legacy stateless refresh sessions. Retain MONGO_DRIVER=motor as the tested rollback selector during the staged driver window; additive indexes/tag/session records are retained, not destructively reversed.
5. Review real provider dashboards, callback/webhook configuration, sender verification and Google API approval. Local mocked tests do not prove external account readiness. Use provider sandbox checks before any live financial action.
6. Complete the explicitly deferred deployment verification later. Review CSP reports/approved third-party origins before moving report-only CSP to enforcement. Review static hosting/security settings on the selected actual host.
7. Use `python tools/package_source.py --output .cache/release-source.zip` to prepare a source distribution. Do not distribute a ZIP of the entire working directory. Local .env files, ignored backups and browser test artifacts must stay local.

Remaining nonblocking technical work: migrate deprecated FastAPI on_event hooks in a separate focused change; staged Vite Engage chunk remains 567.57 kB uncompressed and reports a size warning; Node fs.F_OK and the existing dialog-description test warning remain. Large administrative bulk operations and real multi-business production load/Atlas pool pressure need environment-specific profiling; no 100?200-business capacity or production Core Web Vitals guarantee was invented.

### Exact source files changed during this phase

- `.gitignore`
- `backend/requirements.txt`
- `backend/runtime_config.py`
- `backend/security_policy.py`
- `backend/routes_auth.py`
- `backend/routes_v3_super.py`
- `backend/server.py`
- `backend/.env.example`
- `backend/tests/test_production_readiness.py`
- `backend/tests/test_source_distribution.py`
- `backend/tests/test_runtime_maintenance.py`
- `frontend/package.json`
- `frontend/yarn.lock`
- `frontend/craco.config.js`
- `frontend/buildPublicEnv.cjs`
- `frontend/.env.example`
- `frontend/src/lib/buildPublicEnv.test.js`
- `frontend/vite-stage/vite.config.mjs`
- `tools/package_source.py`

Documentation updated: this existing audit and `docs/IMPLEMENTATION.md`. Ignored local harnesses, screenshots, fixture databases, logs and generated archives/builds are verification artifacts, not source changes for distribution.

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
