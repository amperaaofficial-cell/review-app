# Amperaa v3 — Master Plan

Upgrade in place (React CRA + FastAPI + MongoDB). The existing architecture and stack stay. Phases follow the order in the v3 brief.

| Phase | Scope | Status |
|---|---|---|
| 0 | Safety: seed no longer overwrites passwords, credentials removed from test code, additive migrations, docs, specification.txt | DONE |
| 1 | Plans/entitlements, per-action permissions, full Super Admin "Manage Store", branding locks | PARTIAL (existing: feature flags + 5 owner permissions + Super Admin store tabs) |
| 2 | Google sign-in/sign-up + account linking | NOT STARTED — needs GOOGLE_CLIENT_ID |
| 3 | Multi-image items, rich product fields, multiple catalogs, deep links, Share Center | NOT STARTED |
| 4 | EN/HI/GU review library, language pill, per-store languages, CSV language validation | DONE (customer UI strings for Review/Menu/Info translated; Stamps text still English) |
| 5 | AI review assistance (GPT), topics, budgets | NOT STARTED — needs model choice (Emergent key or OpenAI key) |
| 6 | Customer panel redesign | PARTIAL: glass header with language pill + Info icon, Review shortcut after the name, Info removed from bottom nav, attribution footer |
| 7 | Return Passport, points, tiers, verified visits, favorites | NOT STARTED |
| 8 | Feedback tickets, offers, notifications, campaigns | NOT STARTED |
| 9 | Dynamic QR, shared date filter, store-bounded custom ranges | PARTIAL: date filter (7/30/90/custom, clamped to store start/expiry, timezone-aware) on store + super dashboards |
| 10 | Razorpay billing, Google Business Profile, bookings, branches, widgets, PWA | NOT STARTED — needs credentials and provider approval |
| 11 | Production QA | Per phase |
