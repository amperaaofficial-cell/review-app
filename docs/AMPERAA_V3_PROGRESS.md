# Amperaa v3 — Progress (resume here)

## Done (session 1)
- backend/seed.py: `upsert_user` never changes an existing password (initialises missing accounts only).
- backend/tests/*: credentials come from backend/.env via tests/creds.py (no plaintext in test code).
- Migration `migrate_v3` (seed.py, runs on startup, idempotent): backfills `enabled_languages`, `show_amperaa_branding`, `timezone` only when missing; adds 40 Hindi and Gujarati templates (4 per rating per language) by text-hash upsert; enables en/hi/gu on the demo store once.
- Stores: new fields `enabled_languages` (en/hi/gu), `show_amperaa_branding`, `timezone` (super-only, validated).
- Public suggestions endpoint rejects languages the store has not enabled.
- CSV import validates language ∈ en/hi/gu.
- Analytics: `start`/`end` params; ranges clamped to store start/expiry and today; 422 outside the bounds; timezone-aware day buckets; the response includes `range`.
- Frontend: `storefront/i18n.js` (EN/HI/GU dictionary + LangPill), new customer header (language pill, Info icon, Review shortcut), attribution footer, console Amperaa brand link, DateFilter + useRange (persisted in sessionStorage), StoreEditor language/timezone/branding controls, review library language departments.

## Next (in order)
1. Phase 2 Google auth (ask the user for GOOGLE_CLIENT_ID or use Emergent-managed Google login).
2. Phase 5 AI assistance (integration_expert → GPT model; topics collection; ai_usage_events; budgets).
3. Phase 3 catalog: `images[]` on menu_items (keep `image_url`), product fields, deep links `/s/:slug/:module`.
4. Phase 1 entitlements: `subscription_plans`, `store_permission_overrides`, per-action checks.
5. Phases 7–10.

## Known gaps
- Stamp card UI text is not translated yet.
- If the clipboard fails after a successful claim, the template is still marked used (claim happens first by design to avoid race conditions).
