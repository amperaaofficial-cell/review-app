# Hotel demo data migration

Applied to local MongoDB on 29 October 2026. No application source, environment,
dependency, or schema changes were made.

- Migration: `hotel_taj_skyline_demo_v1`
- Store: **Taj Skyline, Ahmedabad - Demo**
- Store ID: `14a45ae3c4e91966ab1dd743`
- Owner login: `archit@gmail.com` (password supplied by the user; stored as an Argon2 hash)
- Login: http://localhost:3000/login
- Hotel: http://localhost:3000/s/taj-skyline-ahmedabad-demo
- Booking requests: http://localhost:3000/s/taj-skyline-ahmedabad-demo/book
- Catalogs: http://localhost:3000/s/taj-skyline-ahmedabad-demo/explore
- Review suggestions: http://localhost:3000/s/taj-skyline-ahmedabad-demo/review

## Added data

The migration inserts 153 records across existing collections, plus one migration
marker: one hotel and owner membership, the requested owner account, five synthetic
guest accounts, four catalogs, nine categories, 24 listings (five room types,
12 menu dishes/drinks, four services, three packages), six bookings, ten review
templates, eight review topics, six feedback tickets, three offers, loyalty/stamp
records, favorites, eight QR links, two draft campaigns, five sample notifications,
and an audit record.

Bookings use the application's existing request workflow. Arrival is stored in
`preferred_at`; departure, guest count and number of nights appear in `notes`.
This does not add room inventory, availability management or hotel payment logic.

The review templates and feedback are labeled demo samples, not real guest reviews.
Menus, prices, packages, offers and reservations are illustrative. Images are stock
photographs, not verified photographs of the property. Campaigns remain drafts,
and synthetic guests use `example.invalid` addresses with marketing consent off.
The Google Business connection, Google review destination and custom domain are
unconfigured. No messages, payments or reviews were sent to external services.

## Public reference sources

- [Official hotel overview](https://www.tajhotels.com/en-in/hotels/taj-skyline-ahmedabad)
- [Official room categories and specifications](https://www.tajhotels.com/en-in/hotels/taj-skyline-ahmedabad/rooms-and-suites)

## Migration artifacts and validation

The one-off loader lives in `backend/.cache/hotel_data_migration.py`; it is not
part of application startup. Its ignored working directory is
`backend/.cache/hotel_taj_skyline_demo_v1/`:

- `before.json`: local database backup taken before insertion; contains private data.
- `manifest.json`: exact inserted documents and pre-migration source hashes; contains password hashes.
- `verification.json`: API verification results.

These files must remain local and must not be published. The loader uses stable
IDs and insert-only upserts, preserving existing records on rerun. Do not remove
its manifest before rerunning it.

Verified the requested owner login, hotel membership, 17 admin API endpoints,
public catalog counts, all ten new review templates, hotel review suggestions,
six booking records and HTTP responses for the frontend hotel routes. Existing
store/user/catalog/menu/review records were checked against the backup. Application
source, package and environment file hashes remained unchanged.
