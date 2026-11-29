# Table orders and room booking requests

Existing stores keep their current entitlements. New modules are off until Super
Admin enables them in **Store control → permissions**.

## Enable a cafe or restaurant

1. Enable `menu_catalog`, `qr_codes`, and `ordering` for the store.
2. Keep `orders → create` allowed to accept customer submissions. Allow `view`
   for console visibility and `manage` to accept, prepare, deliver, or cancel.
3. Add menu items with a price and **Customer action → Menu item · table order**.
   Existing untyped items behave as menu items. Display-only entries cannot be ordered.
4. Under **QR codes → Table QR codes**, create a dynamic code of type `table`
   for each table. Set the label to its actual table number and leave destination
   empty. Download the QR and place it at that table.
5. The QR opens the menu. Customers open items, choose variants when present,
   add quantities, and submit one cart with contact details and optional notes.
   The server resolves the table from the active QR belonging to this store.
6. Use **Table orders** to accept → prepare → mark ready → deliver to table.
   Cancellation is available before delivery. Completed requests stay in history.

Enable only `menu_catalog` to provide browsing without an order button or checkout.

## Enable hotel room requests

1. Enable `menu_catalog` and `room_bookings`. General appointment `bookings`
   remain independent.
2. Edit each room in Catalogs or the menu editor. Set **Customer action → Hotel
   room · booking request**, its nightly price, and maximum guests. Existing room
   listings must be classified explicitly; their names are not used to guess type.
3. The item detail page offers **Request booking**, with arrival, departure,
   guests, contact details and notes. Estimates use the server's current nightly
   price multiplied by the stay length. Requests support up to 90 nights.
4. Use **Room bookings** to confirm/decline, check in, and complete stays.
   Check hotel availability before confirming. This module manages requests;
   it does not allocate room inventory, guarantee availability, or collect payment.

## Staff and live updates

Owners and Super Admin can create a staff login under **Team → Service staff
access**. Use a separate email and an initial password. Staff sign in at `/login`
on their own device, and can change passwords through Account. Grant table orders
and room bookings separately. Enter an existing staff email to update or revoke
those grants; an empty password leaves the existing password unchanged.

Staff grants never override store feature entitlements or Super Admin action
locks. Staff cannot edit store branding or menu content. New staff have no service
access until assigned. Existing owners/managers retain the store's service access.

An authenticated Server-Sent Events connection updates all open consoles within
about two seconds, across API processes. It rechecks user, store and membership
access while connected. The service desk also retries its list every 15 seconds.
Incoming requests produce an in-app alert. **Enable alerts** requests optional
browser notification permission. The console must be open; background push to a
closed browser is not implemented. Customer receipt details refresh every four seconds while open. The shared tracking
panel uses one POST-based SSE connection while open, and closes it on dismissal.
Visit credentials and legacy receipts stay in the current browser tab's session.

Request numbers are assigned atomically per store. Repeated submission with the
same request key returns the original receipt. Prices and item availability are
validated on the server. Status changes use version checks to prevent two staff
devices overwriting each other. The history records status, time, staff name and
guest-facing note. Totals include all records; the operational table loads 20 matching rows at a time.
Live notification snapshots contain up to 300 recently updated request summaries,
so an older request cancellation can still reach the service desk.
Request value excludes cancelled/declined records and is not payment revenue.

## Verification

From the repository root:

```powershell
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_hospitality.py -q --basetemp .cache/pytest-hospitality
```

From `frontend`:

```powershell
npm.cmd run build
```


## Hospitality upgrade (local implementation, 29 November 2026)

### Customer ordering, visits and tracking

The compact shared table button opens a responsive tracking sheet on phones and a
modal on larger screens. Validated table labels remain available on every customer
tab; an invalid QR never supplies a table identity. Orders and room requests have
separate sections, and completed/cancelled/declined requests are paginated separately
from active requests. Every request keeps its own ID, number, receipt token, items,
version, billing and history. New submissions never append to an earlier order.

The browser generates a cryptographically random visit credential. Only its SHA-256
hash is stored on service requests. Tracking requires this credential, an authenticated
customer ID, or existing private receipt tokens, always constrained to the store.
A table label, public QR, phone or email cannot authorize tracking. Guest records are
not linked to later accounts merely because their contact details match.

The tracking stream carries credentials in a POST body rather than a public URL. It
rechecks access, refreshes expired authenticated sessions, reconnects after disconnection and invalidates the relevant query
pages when owned requests change, including requests outside the first page. Receipt
details retain the existing four-second refresh. No preparation time or inventory
availability is invented.

Food cards and detail pages support Add and minus/quantity/plus controls for each
variant. Quantity one decrements to removal; both frontend and backend enforce 50
per item option, including duplicate submitted lines. Carts are scoped by store,
authenticated account or guest session, and survive navigation. The cart includes
available images, variants, unit prices, subtotals, notes, contact fields, clear-cart
confirmation and continue-ordering. Server catalog prices and availability remain
authoritative.

Room details retain galleries, variants and sharing, show capacity and the hotel
confirmation requirement, and link to available related rooms from the same store.
Date/guest selection retains the one-room request rule and server-validated nightly
estimate. Food details similarly link to available related menu items. WhatsApp
shares store, item, public link, description and price without receipt credentials.

Logged-in contacts are filled from the existing account profile. Checkout edits use
`PATCH /auth/profile`; phone values are validated and normalized without treating
self-reported numbers as verified identities. Guest contact details are reused in
memory during the visit. Persistent device storage is opt-in, scoped to the store,
and removable by unticking Remember my details. Historical request contact snapshots
are not rewritten by routine profile or contact edits.

### Customer cancellation

`POST /public/stores/{slug}/service-receipts/{token}/cancel` accepts a version and
optional reason. It validates the store and private receipt and atomically compares
both version and status. Orders can be cancelled from requested, accepted, preparing
or ready; rooms from requested or confirmed. Delivered orders, checked-in rooms and
terminal requests cannot be cancelled by customers. The customer confirms before
submission. A timestamped customer cancellation event is appended to history.

Cancellation changes status and version, preserves all financial amounts, and reaches
the existing service stream/cancellation alarm. It does not transfer money. Recorded
payment, balance and refund information remain visible using existing billing rules.

### Customers, staff and Super Admin

The existing `customers` permission module and Super Admin action matrix are reused:
view, create and edit govern the new contact directory. Existing loyalty customer
exports remain available through the original endpoint and their own export permission.
The new Store Admin Customers screen supports phone/name/email search, activity and
creation-date filters, manual entry, editing, store access/account status, first/last
activity, order/room counts, paginated history and contact audit events. It queries
only the selected authorized store.

Staff need explicit `customers_view`, `customers_create` and `customers_edit` membership
grants. Missing grants mean denied. An owner may grant only actions currently allowed
by Super Admin. Locked actions remain blocked on every API call, including after a
grant was previously assigned. Team Edit access loads existing grants; omitted customer
grants are preserved rather than silently reset. No customer export/delete/admin
account privilege is implicitly assigned to staff.

Super Admin Customers supports all-store search, individual stores, date/activity,
store access and linked account status filters. Each store relationship remains a
separate record. Details show request history and the latest customer audit events.
Super Admin can deactivate/reactivate store relationships independently of global
customer accounts. Directory reads and modifications are audited without duplicating
raw contact data into audit metadata.

The customer account-delete action is replaced by Contact Support for Account
Assistance. Customers submit assistance, closure or privacy requests; Super Admin
reviews them in Customers. Global deactivation revokes sessions, eligible reactivation
is available, and anonymization removes the account/contact profile's personal fields.
An extra explicit retention-review confirmation can redact linked historical contact
snapshots and free-text notes while retaining request IDs, amounts, billing changes
and booking/audit records. Anonymized accounts cannot be reactivated. Anonymous legacy
records must not be attributed to an account through an unverified matching phone.

### Admin operations and sound

Table orders and room requests use responsive operational tables. Desktop rows show
request/date, table or room/stay, customer/phone, items, amount/payment and status.
Phones stack each row's fields without a horizontal main-list scrollbar. Load 20 More
appends another server page; search/status/date/table/customer/sort changes reset the
query. Loaded IDs are deduplicated. Existing full-period totals, daily reporting,
CSV export, billing editing, version conflicts and activity histories remain in place.

Sound preferences and pending/acknowledged events are scoped by authenticated operator
and store. Explicit activation preloads and unlocks both existing WAV sources; optional
notification permission is requested from the gesture. A saved preference is restored
on reload. New operators are never opted in by unrelated clicks. Placement rings until
acknowledged, cancellation has priority, and mute preserves unacknowledged requests.
There is no visibility-change stop. The existing console-wide SSE listener survives
page navigation and retains the network fallback.

Web Locks select one audible leader per operator/store across console tabs. BroadcastChannel
and storage synchronize pending events, acknowledgements and mute. A storage lease is
the fallback where Web Locks is unavailable. Shared alert mutations also use Web
Locks when available so simultaneous enqueue/acknowledgement cannot discard alerts. Acknowledged event keys prevent replay
from duplicate snapshots or another tab. If playback is blocked, Resume sound is shown.
Browser autoplay, suspended/background pages, sleeping devices and closed browsers
remain platform limitations; audible playback cannot be guaranteed after sleep or closure.
No Web Push infrastructure is introduced.

### Collections and migration

- `store_customers` is the new store contact collection, with account, private visit,
  manual or legacy identity keys. It is not a second global authentication system.
- `service_requests` gains optional customer/contact/visit links and email snapshots.
  Counters, receipt tokens, existing IDs, statuses and billing values are preserved.
- `users` gains a normalized phone on profile updates and supports reviewed lifecycle actions.
- `store_memberships` gains action-specific customer grants.
- `notifications` stores account assistance requests using a dedicated type and review status.
- `audit_logs` records contact access/changes, assistance review and account lifecycle actions.

`seed.ensure_indexes` adds indexes for store/identity, contact searches, store/customer/
visit request lookups and recently updated live requests. Phone is not globally unique.
No destructive schema operation or automatic legacy rewrite is performed.

`backend/migrations/backfill_store_customers.py` is an explicit, idempotent backfill.
It links legacy service requests and established loyalty/preferences/appointment account
relationships. Anonymous legacy requests remain independent unless a reliable stored
visit/account association already exists. Run against a backed-up development database
first, with `MONGO_URL`, `DB_NAME` and `CONFIRM_HOSPITALITY_BACKFILL=yes` supplied through
the execution environment. The script deliberately does not load a production .env.
It does not change receipt tokens, request numbers, statuses, timestamps or amounts.

Recovery: retain the database backup and deploy the prior application if needed. The
additional nullable fields/collection/indexes can remain in place; the previous code
ignores them. Do not delete requests or reset counters as a rollback mechanism.
The backfill and live index creation were not executed against a live database in
this task.

### Added and extended API surface

- Public POST service-tracking and service-tracking/stream: authenticated/visit/receipt
  ownership, active/history pages of 20.
- Public POST service-receipts/{token}/cancel: customer-only cancellation operation.
- Existing POST service-requests: contact links, visit association, email snapshot,
  aggregate variant quantity validation and protected idempotent retry.
- Existing GET service-report: 20-row pages, sort/table/customer filters.
- Existing service-stream and optional live service-requests snapshots: recently
  updated summaries, credential redaction, correct authorization and cache refresh.
- Store GET/POST/PATCH customer-contacts and GET customer-contacts/{id}: contacts/history.
- Super GET customer-contacts, GET customer-contacts/{store}/{id}, PATCH .../access.
- Auth POST account-assistance; customer DELETE account returns the support-workflow message.
- Super GET/PATCH account-assistance and POST customer-accounts/{id}/action.
- Existing service-team and account profile APIs: compatible customer grants and phone validation.

### Implementation file inventory

Modified backend: `core.py`, `routes_auth.py`, `routes_hospitality.py`, `seed.py`,
`server.py`, `service_reporting.py`, `tests/test_hospitality.py`.
New backend: `store_customers.py`, `migrations/backfill_store_customers.py`,
`tests/test_hospitality_upgrade.py`.

Modified frontend: `console/AdminApp.jsx`, `console/SuperApp.jsx`,
`console/ServiceDesk.jsx`, `console/ServiceSoundAlerts.test.jsx`,
`console/useServiceAlarm.js`, `console/v3/Setup.jsx`, `storefront/AccountView.jsx`,
`storefront/Explore.jsx`, `storefront/Home.jsx`, `storefront/Hospitality.jsx`, `index.css`.
New frontend: `console/Customers.jsx`, `console/useServiceAlarm.test.jsx`,
`storefront/ServiceTracking.jsx`, `storefront/Hospitality.test.jsx`.
Documentation: this file. Browser scripts, screenshots, dependency caches and build
artifacts stay in ignored local directories.

### Verification and remaining release work

The targeted offline backend suite covers pricing, guest/account/store ownership,
cancellation eligibility/races, staff grants and Super Admin locks, contact isolation,
privacy actions and HTTP authorization boundaries. The complete frontend Jest suite
covers existing features plus independent submissions, variant quantities, contact
reuse/session isolation, guest opt-in behavior and multi-tab alarm coordination.
A local headless browser smoke test uses isolated API fixtures for two separate orders,
tracking, cancellation/history, room requests, share controls and 20+5 admin rows at
390px and 1440px. This checks the actual production bundle, not live persistence.

Live API-dependent tests require a backend on localhost:8001; that service was absent.
Some existing regression tests skip without their configured live services. Database
backfill/index execution, live database integration, production deployment and audible
verification on operators' actual browsers/devices remain release validation work.
No commit, push, merge or deployment was performed for this implementation.


Recorded verification results:

- Targeted backend suite: **66 passed, 43 skipped**. Existing live-API-dependent
  tests could not run against localhost:8001 because no backend was listening.
- Complete frontend suite: **21 suites, 114 tests passed**.
- Frontend production build: **passed**; Python syntax and `git diff --check`: **passed**.
- Local production-bundle browser smoke: **passed** at phone and desktop widths.
  Native WAV playback state and Web Locks were also checked in two tabs sharing one
  browser context: one audible engine, cancellation priority, shared acknowledgement,
  mute and re-enable recovery. This does not verify speaker output on a real device.


### Storefront design corrections

The tracking sheet constrains all grid children to the viewport and wraps its two
section buttons, including at 320px. Catalog cards use a circular plus action beside
the price for food and a circular calendar action for rooms. Variant items open their
options rather than silently choosing an option. Large card-level Add/Request booking
buttons are removed; the full action stays on item details. Detail quantity controls
match the Add button's width and 48px height, with equally sized minus/count/plus areas.

A branded floating cart shows quantity and total above navigation whenever food is in
the cart. A first-add cue and brief animation explain where it is, once per visit;
the cue can be dismissed and respects reduced-motion settings. The regular cart bar
remains available while browsing. It hides during dialogs without changing page
spacing. INR display prices use the rupee sign with Indian digit grouping; stored
currency codes and other stores' currencies remain unchanged.

Design validation: the full frontend suite now has **22 suites / 118 passing tests**.
Production-bundle browser checks cover 320, 360, 390 and 768px, matching Add/quantity
sizes, circular actions, no horizontal sheet overflow, rupee labels, and the one-time
cart cue. The existing order/booking and native two-tab audio smoke checks still pass.


### Operational ordering availability

Store owners can use the dedicated **Ordering availability** page or the QR codes
page to pause new requests. Super Admin can select a
store in Store control and open **ordering-availability**. The store switch pauses
new table orders and item-specific room requests across direct links and QR codes.
Each table QR also has its own switch. Global off overrides table settings;
reopening the store preserves each table's setting. Printed QR destinations and
browsing are unaffected by an ordering pause. Disabling a QR itself still follows
the existing QR behavior.

Staff require the explicit **Manage ordering availability** service-team grant.
This is separate from handling orders/bookings. The `ordering_controls` module's
view/manage locks, store membership, and subscription restrictions are enforced
server-side. Every availability change is written to the store audit log.

Missing `ordering_enabled` fields on stores and QR documents default to on, so
existing stores and permanent QR codes need no migration. These switches do not
change feature entitlements, creation locks, existing requests, billing, receipts,
customer ownership, or legacy appointment booking functionality.

The public `service-availability` endpoint is uncached. The storefront refreshes it
every five seconds and on focus, hides Add/Book/quantity actions and the scan-table
prompt while paused, and rechecks before sending checkout. Availability failures
hide new-request actions. Stored carts are retained for reopening; existing
requests remain accessible. The request API checks current store/table settings
both before processing and again before inserting the request, so stale pages
cannot bypass the pause.

API routes:
- `GET /api/stores/{id}/ordering-controls`
- `PATCH /api/stores/{id}/ordering-controls` with `{ "enabled": false }`
- `PATCH /api/stores/{id}/ordering-controls/tables/{qr_id}` with the same body
- `GET /api/public/stores/{slug}/service-availability?code={optional_qr_code}`


### Customer sign-in at final checkout

Guests can browse items and rooms, build carts, and enter booking dates and notes.
Only final submission requires an authenticated customer account. Checkout offers
the existing Google and email/password (including registration) sign-in form in a
modal, without navigating away or clearing drafts. Successful sign-in resumes the
same request once; incomplete contact/stay details remain open for completion.
Cancelling or failing sign-in preserves the cart and form. Existing service pauses
are still checked before submission and by the server.

Guest-to-customer sign-in transfers the in-progress cart into the account cart and
preserves the mounted booking form. Signing out or switching between customer
accounts resets the visible private state. Guest receipt/visit storage is cleared
after transfer so logout cannot retain access to the previous customer's requests.
Final order/room requests are owned by the signed-in customer; a retry key belonging
to another account is rejected.

The My orders box is shown only when there are active requests and is never shown
on Review, Rewards, or Account. Its tracking dialog contains only active requests
and no table/QR metadata card. Previous orders and bookings are available in the
signed-in Account tab, including on another device through account ownership.


### Customer account controls

Store-data bulk deletion has been removed from Account preferences and from the
public preferences API. Preference editing and Save remain available. Rewards no
longer contains a sign-out control; Account retains sign-out. Account logout updates
the mounted session query directly after server confirmation, cancels in-flight
private queries, and removes private caches without clearing the connected query
cache. This updates the page without a refresh and prevents late responses from
restoring the old customer.
