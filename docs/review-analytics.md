# Review Analytics implementation report

The Super Admin sidebar now links to `/super/review-analytics`. Store detail pages use `/super/review-analytics/stores/:storeId`. All statistics come from MongoDB; the dashboard contains no sample statistics.

## Files

| File | Change |
| --- | --- |
| `backend/routes_review_analytics.py` | Protected aggregation APIs, validated filters, pagination, attribution and calculations |
| `backend/routes_public.py` | Successful copies now snapshot template language, text, tags and snapshot version |
| `backend/server.py` | Register the analytics router |
| `backend/seed.py` | Register five additional analytics indexes in the existing index setup |
| `backend/tests/test_review_analytics.py` | Database-backed calculation, security, history and pagination tests |
| `frontend/src/console/SuperApp.jsx` | Sidebar entry and global/store routes |
| `frontend/src/console/super/ReviewAnalytics.jsx` | Dashboard, charts, tables, filters, history and store navigation |
| `frontend/src/console/super/ReviewAnalytics.test.jsx` | Dashboard interaction and state tests |
| `frontend/src/console/super/Cooldowns.jsx` | Invalidate analytics after cooldown management changes |

## APIs

All routes require an authenticated `super_admin`, including the options endpoint:

- `GET /api/super/review-analytics/options`
- `GET /api/super/review-analytics/overview`
- `GET /api/super/review-analytics/stores`
- `GET /api/super/review-analytics/stores/{store_id}`
- `GET /api/super/review-analytics/languages`
- `GET /api/super/review-analytics/stores/{store_id}/languages`
- `GET /api/super/review-analytics/usage-history`
- `GET /api/super/review-analytics/trends`

Common analytics filters are store, language, industry, store status, store-name search and period. Periods are 7, 30, 90, all time and custom. Custom ranges require both dates, include both selected calendar days, cannot end in the future and span at most 366 days. Dates use Asia/Kolkata. History additionally accepts rating, template ID and successful/current cooldown status. IDs, sort keys, directions, languages and pagination are validated server-side. Store and history pages default to 25 rows and are capped at 100; store options are paginated in batches of 50.

## Collections and calculations

- `stores`: current store identity, industry, status and enabled review languages.
- `review_templates`: active templates and store/global industry scope.
- `review_cooldowns`: current independent cooldown for each `store_id + review_template_id`.
- `review_usage_events`: authoritative successful copies. Neither `analytics_events`, legacy `review_usage`, nor cooldown records are added to usage totals.

An eligible template is active, uses a language enabled for that store, and is explicitly assigned to the store or is a global template applicable to its industry. An explicit assignment follows existing scope behavior even if the template's industry differs. Expired and cleared cooldowns do not block availability.

| Metric | Definition |
| --- | --- |
| Eligible templates | Current eligible active templates for one store |
| Available | Eligible templates without an active, unexpired store-specific cooldown |
| In cooldown | Eligible templates with an active, unexpired store-specific cooldown |
| Total uses | Successful copy events in the selected period |
| Unique used | Distinct templates copied by that store in the selected period |
| Usage percentage | Unique used / eligible templates × 100 |
| Availability percentage | Available / eligible templates × 100 |
| Cooldown percentage | In cooldown / eligible templates × 100 |

Zero denominators return 0%. Available + cooldown always equals eligible inventory. Total uses and unique used are separate metrics. Global availability totals sum store/template pairs because a shared template can be available for one store and blocked for another. Global unique used similarly counts distinct store/template pairs. The active-template KPI separately shows the distinct eligible template catalog and labels its store/template slot total.

Inventory is a current snapshot. Period filters affect historical uses, unique used and usage percentage, while retaining the current eligible denominator. Historical templates that have since been retired or deleted still count as used; the specified ratio can consequently exceed 100%. Historical availability cannot be reconstructed from current cooldown rows. Only successful uses receive a previous-period comparison, using the preceding equal-duration interval; an empty previous period shows an absolute change without inventing a percentage.

Unfiltered global usage retains events for deleted/unassigned stores and reports their count separately. Filters requiring current store attributes exclude unmatched events. This explains any difference between global history and the sum of current-store rows.

## Historical language and content

New successful copy events snapshot language, original template text and tags. Existing records are not rewritten. For legacy records without a language, fallback attribution requires a matching nonempty template hash and template creation/update timestamps proving that the linked template had not changed at copy time. Otherwise the event is shown separately as **Unclassified**. Edited or deleted templates cannot silently rewrite historical attribution. Historical text/tags are unavailable unless supplied by the copy snapshot or that same reliable linked template.

Cooldown expiry in history is the expiry recorded at copy time. The separate current cooldown badge/filter reflects the current store/template record. An expiry never creates a usage event.

## Charts and interactions

Global charts: availability donut, eligible-language distribution donut, store total/unique usage comparison, store availability/cooldown comparison, grouped language usage across stores, and total successful-copy activity line.

Store charts: eligible-language donut, language availability/cooldown bars, language usage bars, language usage percentage bars, and activity lines per language. The shared availability donut is also displayed.

Comparison charts show the top 12 matching stores by uses; the paginated table includes every matching store. Each store row can expand its complete language breakdown and links to its detail page. History and all metrics respect their applicable filters without reloading the application. All interface labels remain English.

Finite periods use daily trend buckets; all time uses monthly buckets. Missing buckets are zero-filled, with an all-time bound of 1,200 months. Charts use existing Recharts, and the page uses the existing console components and styling. Empty data produces explicit empty states, with loading and retry states for requests.

## Performance and refresh

MongoDB performs scope joins, grouping, percentages, sorting and pagination. No full raw collection is loaded into Python. Template lookups for aggregate usage project only attribution fields; content is retrieved for history. Five indexes are registered: `review_analytics_store_period`, `review_analytics_period`, `review_analytics_assigned`, `review_analytics_global`, and `review_analytics_store_filters`. Existing startup index setup provisions them idempotently. No manual index/schema changes were made to the application database during verification.

The frontend reuses overview results for language/comparison displays rather than issuing duplicate language requests. Metrics refresh every 30 seconds, on window focus, on mounting, and through Refresh. Cooldown management invalidates analytics immediately. There is no server analytics cache; a copy is reflected by the next query/refresh.

## Verification and observed data

Read-only verification against the configured application database on 27 November 2026 found 3 stores, 1,086 distinct eligible active templates, 1,173 eligible store/template slots, 1,163 available slots, 10 in cooldown and 45 successful uses. Language slot totals were English 1,040, Hindi 55 and Gujarati 78. Reliable historical attribution yielded 9 English uses, 1 Gujarati use and 35 unclassified uses. These are observations at verification time, not dashboard constants. No missing historical languages were fabricated or backfilled.

Database-backed tests cover shared/global and assigned templates, industry scope, enabled languages, active/expired/cleared cooldowns, repeated copies versus unique templates, percentages including a historical ratio above 100%, all languages, unknown attribution, new copy snapshots, date boundaries, authorization on every endpoint, invalid inputs, empty scopes and pagination across 64 fixture stores, 150 extra templates and 500 repeated copies. Fixtures use generated disposable databases and remove only their own test database.

Frontend verification: all 62 tests across 11 suites pass, and the production build succeeds. Browser verification of the production build uses read-only snapshots of actual API results, with a test authentication fixture. At 390px and 1440px it verifies rendered chart paths, language filter requests, detail/back navigation, empty states, absence of horizontal overflow and zero browser errors. The mobile availability chart was also visually inspected.

Backend verification: all 53 tests pass across `test_review_analytics.py`, `test_review_cooldowns.py` and `test_hospitality.py`, including 13 new analytics tests. The existing pytest configuration runs two workers with `loadscope`. Two existing dependency deprecation warnings concern Starlette's `python_multipart` import. The frontend build compiles successfully; Node also emits an `fs.F_OK` deprecation warning.

Verification commands:

```powershell
$env:RUN_REVIEW_DB_TESTS='1'
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_review_analytics.py backend/tests/test_review_cooldowns.py backend/tests/test_hospitality.py -q --tb=short
# From frontend:
$env:CI='true'
npm.cmd test -- --watchAll=false --runInBand
npm.cmd run build
```

## Store-list remaining reviews

The Stores table now includes a circular **Reviews remaining** indicator between Expiry and Actions. Its value is current available reviews / eligible active reviews × 100, rounded to one decimal for display, alongside available/total counts. More than 50% is green; more than 20% through 50% is yellow; 20% or less is red. A store with no eligible reviews shows 0% and “No eligible reviews”. The indicator links to that store's detailed review analytics.

The **Low reviews first** toggle lives beside the search and status filters in Stores. It sorts the existing table in place, preserves those filters, resets pagination to page one, and highlights the button while enabled. Clicking again restores newest-first ordering. There is no separate low-review route or sidebar entry. This uses `GET /api/super/stores?sort=reviews_remaining`: all matching stores are sorted by the unrounded remaining percentage ascending, then available count, name and ID, before pagination. Empty stores appear first. Normal list requests aggregate inventory only for the current page; low-review requests calculate inventory for all matching stores to establish correct ordering. Both reuse the analytics eligibility and independent cooldown calculation without scanning usage history.

Store availability refreshes on mounting/focus and every 30 seconds. Template creation, edits, assignment, deletion, and CSV imports invalidate store/analytics queries, as do cooldown changes. A Review library button opens the existing template management workflow for replenishing reviews.

The Stores sidebar entry displays a red badge with white text counting all stores with **40% or less** currently available reviews, including stores without eligible inventory. Zero counts render no badge. This global count is independent of table filters and pagination and uses the same eligibility/cooldown pipeline through the super-admin-only `GET /api/super/stores/review-alerts` endpoint. Exact threshold checks use integer cross multiplication before display rounding. The badge refreshes every 30 seconds and on focus, and existing store-query invalidation refreshes it after review-library or cooldown changes. It is also visible in the collapsed and mobile navigation.

Badge verification: all 15 analytics backend tests and all 74 frontend tests pass; the production build succeeds. Integration coverage includes zero, exactly 40%, ten qualifying stores, empty inventory, cooldown expiry and authorization. Production-build browser checks verify a controlled count of ten with red/white styling, the mobile badge, zero-count removal, and unchanged in-place sorting. The badge component is `frontend/src/console/super/StoreReviewAlertBadge.jsx`; shared navigation renders it through `frontend/src/console/Shell.jsx` only for the Super Admin Stores item.

## Bulk template deletion

The Review template library toolbar includes **Bulk delete (N)**, enabled after selecting templates. The confirmation states the selected count and the effect on all stores. Cancel performs no mutation. Deletion is disabled while submitting; failures preserve the selection for retry. Select-all operates on the current page while preserving selected items from other pages, and changing filters clears selection. Successful deletion clears selection, returns to page one, refreshes the library, store remaining percentages, sidebar alerts and analytics.

`POST /api/super/templates/bulk-delete` accepts an explicit `template_ids` list of 1–1,000 IDs and an optional `store_id`, and requires Super Admin permissions. Every ID is validated before mutation and duplicates are deduplicated. Individual deletion accepts the same store context as a query parameter. Both routes use the unified deletion policy below. Responses distinguish hard-deleted, store-removed, and protected/skipped templates. Existing missing IDs are harmless. Successful requests create audit entries recording IDs and actual counts. Usage events and cooldown history are preserved. No live templates were deleted during implementation or verification.

Frontend coverage checks selection, confirmation, cancel, failure/retry and filter changes. All 78 frontend tests and 17 analytics/backend tests pass and the production build succeeds. Browser checks at 390px and 1440px use isolated API fixtures to verify selected-only deletion, refresh and cancellation without changing application data. Database-backed tests use disposable databases to verify authorization, validation-before-mutation, audit data and preserved history.

## Connected store scope and deletion policy

The selected-store Review library now includes both explicit assignments and inherited global templates, respecting industry, enabled languages and persistent store exclusions. Selecting a store reveals **Delete all store reviews**, which includes inherited globals across every page, rating and enabled language, independently of other filters. The confirmation previews hard deletions and store-only removals. Successful removal returns to page one and invalidates library, Stores, sidebar alerts and analytics. With no eligible active reviews left, the store displays **0% remaining in red** and contributes to the **40%-or-less warning count**.

Super-admin-only APIs:

- `GET /api/super/stores/{store_id}/templates/delete-all-preview`
- `POST /api/super/stores/{store_id}/templates/delete-all`

All deletion paths use these rules, evaluated again at execution:

- A template belonging to one applicable store (or no remaining stores) can be hard-deleted.
- A shared template can be hard-deleted when **every applicable store** has an active, unexpired cooldown for that template.
- Otherwise it is removed only from the selected store. Its explicit assignment is pulled and that store is added to `excluded_store_ids`, preventing global inheritance from making it reappear.
- Without a selected store, shared templates still available elsewhere are protected: individual deletion returns a clear conflict; bulk deletion reports the protected count and asks the admin to select a store.

Applicable stores include matching global scope and explicit assignments, enabled language and existing exclusions. Cleared and expired cooldowns do not authorize shared hard deletion. Scope classification is performed through MongoDB lookups/grouping; deletion streams bounded batches, and scope fields are checked again on mutation. Global catalog counts, per-store analytics, availability/cooldown totals, public suggestions/copy access, and library filtering all respect exclusions. Explicit assignment or duplicate-CSV assignment restores the selected store's access to the existing identity, retaining its cooldown history.

Store existence and IDs are validated. Usage events, cooldown records and existing audit history remain intact after either removal type. A `template.store_remove_all` audit records the target store and actual counts. Repeating the action on an already-cleared store reports zero removals. No application database reviews were removed during development or testing. There is no automatic replay of older deletion actions; stores cleared under the old explicit-assignment behavior can use Delete all again to remove inherited reviews.

Tests cover 39 scoped templates spanning multiple pages, inactive templates, inherited globals, other-store isolation, conditional hard deletion, expired/cleared cooldown protection, explicit re-assignment, history retention, idempotency, authorization and invalid stores. A full API lifecycle checks removal → zero library rows → zero inventory/availability → sidebar warning count, and direct-copy rejection after removal. Frontend tests verify store context and protected-count feedback as well as cancellation/retry/refresh. All **61 backend regression tests and 83 frontend tests pass**, and the production build succeeds. Production-build browser checks use isolated API fixtures for both deletion workflows and the resulting red 0%/sidebar count at desktop and mobile widths.

Additional changed files: `backend/routes_super.py`, `frontend/src/console/super/Stores.jsx`, `frontend/src/console/super/Stores.test.jsx`, and `frontend/src/console/super/Templates.jsx`. The existing analytics fixture now checks remaining counts and ordering across three pages, including 0%, 20%, 50%, 80% and 100% stores and search/status filtering. Seven new frontend cases check ring colors and counts, zero inventory, analytics links, sort requests and filters. The updated regression result is **54 backend tests and 69 frontend tests passing**, with a successful production frontend build.


## Store-first analytics and searchable filters

Review Analytics now opens on **Stores overview**, with live store-name search, inventory and usage metrics, five-star totals, five-star cooldown counts and cooldown percentages. Store links open the detailed view while preserving language/date filters and clearing discovery-only store filters. **All store analytics** opens the combined report; it is also available from store detail. The Review library toolbar links to analytics for the currently selected store, or the stores overview.

Both reports include a 1–5 star inventory breakdown with available/cooldown counts and percentages per rating. These describe eligible library templates, rather than reviews posted on an external platform. Ratings follow the existing store assignment, industry, language and exclusion rules. Shared templates contribute one slot per eligible store. Availability is current and independent for each store; period filters continue to apply only to successful-copy history.

The new protected `GET /api/super/review-analytics/inventory` endpoint returns paginated full review text, rating, language, tags, store, template ID, current availability and cooldown expiry. It supports existing store filters plus `rating`, `availability` (`available` or `cooldown`) and literal review-text search (`text`). Page sizes are capped at 100. Current inventory includes unused templates; successful-copy history remains a separate table and now shows the full available historical text.

Console filters offering All/Any options use a shared searchable dropdown. Matching options update while typing, with arrow-key/Enter selection and Escape dismissal. Analytics store search queries the paginated options endpoint independently of the report's store-name filter. The shared table viewport uses a maximum height instead of a fixed height, and permits native scroll chaining: overflowing rows scroll inside the table, while short/empty tables and table boundaries allow the surrounding page to scroll.

Verification: 207 frontend tests and 24 disposable-database analytics tests pass. The production build succeeds. Isolated production-build browser checks at 390px and 1440px cover live option filtering, store-first layout, rating inventory, store navigation, internal row scrolling, scroll chaining, short-table sizing, horizontal overflow and browser errors. No application data, commits, pushes or deployments are part of this change.
