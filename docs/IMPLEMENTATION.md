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
