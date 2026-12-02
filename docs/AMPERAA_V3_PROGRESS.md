# Amperaa v3 — Progress (resume here)

## Session 1 (done)
Password-preserving seed, credentials out of test code, EN/HI/GU review templates, per-store languages, header, attribution, bounded date filters.

## Session 2 (2026-10-28) — implemented in place (React + FastAPI + MongoDB)
- Permission engine (core.py `authorize`/`perm_allowed`): feature entitlement + Super Admin per-action locks (`store.action_permissions`) + legacy owner_permissions + team roles (owner/manager/staff) + subscription expiry → read-only. Super UI: /super/control → permissions matrix + module toggles.
- Google sign-in (GIS ID token, `/api/auth/google`, `/google/link`, `/google/unlink`), never auto-links by email; forgot password (needs RESEND_API_KEY), Super Admin reset link, `/reset-password`, profile edit, customer account deletion.
- AI drafting (`/api/public/stores/{slug}/ai/draft`, direct OpenAI Responses API, configured with `OPENAI_API_KEY` and `AI_MODEL`), modes manual/ai/hybrid/disabled, daily/monthly/budget/regeneration limits, usage + cost in `ai_usage_events`; topic chips (`review_topics`) EN/HI/GU with prompts; suggestions filtered by topic tags.
- Clipboard fix: suggestion is only claimed after a successful clipboard write.
- Catalogs (`catalogs`), multi-image galleries, advanced item fields + translations; legacy items migrated into a "main" catalog (additive).
- Customer redesign: sticky glass header, pill bottom nav, Home sections (builder), Explore, item detail with swipe gallery/fullscreen/zoom, Review, Rewards, Account, Feedback, Booking; deep links `/s/:slug/...`; full EN/HI/GU strings incl. stamp card.
- Return Passport, points/tiers/milestones/birthday (`loyalty_accounts`, `loyalty_transactions` idempotent), favourites, shareable collections, experience memory with consent, notifications.
- Campaigns (in-app delivered; email/WhatsApp/SMS logged `provider_not_configured`), feedback tickets, offers + redemption codes, dynamic QR `/api/public/q/{code}`, bookings, PWA manifest + sw.js, embed widgets `/embed/:slug/:module`, resellers.
- Analytics `/analytics/v3` + CSV/XLSX export; plans, subscriptions, manual payments, invoices; Razorpay order/verify/webhook; Google Business Profile OAuth/sync/reply; host-managed daily scheduler → `/api/cron/daily`.
- Tests: iteration_4 — backend 29/29 new + regression pass; UI flows pass. Fixed afterwards: gallery URL typing, prefs wipe confirm/refresh, birthday button only in birthday month, unknown deep link → home, language switch keeps review state, legacy subscription validation, campaign re-run blocked/deduped, QR redirect checks store is live.

## Needs real-world activation
GOOGLE_CLIENT_ID/SECRET (sign-in + Business Profile API approval), RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET, RESEND_API_KEY (email recovery/campaigns), WHATSAPP_TOKEN, SMS_API_KEY.

## Known gaps
- Native date inputs on customer prefs/booking; item gallery caption not translated.
- Multi-branch = existing multi-store membership + store switcher (no cross-branch dashboard yet).
