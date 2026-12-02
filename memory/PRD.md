# Amperaa Review — PRD

## Original problem statement (user's words, abridged headings)
"Amperaa Review" multi-tenant business engagement and Google review assistance platform with three panels (Customer `/s/:slug`, Store Admin `/admin`, Super Admin `/super`). User chose MongoDB only (free 512MB cluster), no paid subscriptions where avoidable. Later: "AMPERAA REVIEW APP 3.0 — COMPLETE EXISTING PROJECT UPGRADE" and "AMPERAA V3 — COMPLETE ALL REMAINING PHASES NOW": upgrade in place, never change existing IDs/passwords/roles/data, redesign only the customer UI, implement permissions, Google login, AI + manual review assistance with topics, full EN/HI/GU, catalogs + galleries, deep links, Return Passport, loyalty, favourites, experience memory, retention journeys, feedback, offers, dynamic QR, analytics with store-bounded date filters, subscriptions/Razorpay, Google Business Profile, bookings, multi-branch, NFC links, PWA, widgets, page builder, reseller foundation, notifications; honest not-configured states for missing credentials.

## Architecture
React (CRA) + FastAPI + MongoDB (Motor). Routers: routes_auth, routes_public, routes_store, routes_super, routes_media, routes_v3_store, routes_v3_public, routes_v3_super. Permission engine in core.py. Additive idempotent migrations in seed.py (`migrate_v3`, `migrate_v3b`). Host-managed daily scheduler → `/api/cron/daily`. Optional AI: direct OpenAI Responses API using OPENAI_API_KEY and AI_MODEL.

## Implemented
- 2026-10-2x: MVP (3 panels, templates + global cooldown, QR, menu, stamps, analytics, domains), built-in image storage.
- 2026-10-28 (V3 session 1): password-safe seed, EN/HI/GU templates, language pill, header, attribution, bounded date filters.
- 2026-10-28 (V3 session 2): all modules listed in docs/AMPERAA_V3_PROGRESS.md. Tested: iteration_4 (backend 29/29 + regression), iteration_5 (fix retest 6/6 + 49/49 regression, frontend 95%; remaining language-reload item fixed and verified by screenshot).

## Pending activation (credentials)
GOOGLE_CLIENT_ID/SECRET (+ Business Profile API approval), RAZORPAY keys + webhook secret, RESEND_API_KEY, WHATSAPP_TOKEN, SMS_API_KEY.

## Backlog
- P1: Calendar date pickers for customer forms; cross-branch owner dashboard; translate gallery caption.
- P2: Reseller self-service console; WhatsApp provider integration when credentials exist.
