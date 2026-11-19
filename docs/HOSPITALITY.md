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
closed browser is not implemented. Customer receipts refresh every four seconds
while open and are saved in the current browser tab's session.

Request numbers are assigned atomically per store. Repeated submission with the
same request key returns the original receipt. Prices and item availability are
validated on the server. Status changes use version checks to prevent two staff
devices overwriting each other. The history records status, time, staff name and
guest-facing note. Totals include all records; the list shows the latest 300.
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
