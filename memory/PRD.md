# PRD — Amperaa Review

## Original problem statement
AMPERAA REVIEW — MASTER BUILD PROMPT: a real, working, scalable, mobile-first, multi-tenant business engagement and Google review assistance platform. It has exactly three panels: Customer (branded store page with 1–5 stars, three DB-sourced review suggestions, regenerate/edit/copy, Google link, info, socials, menu/catalog, stamp card), Store Admin (analytics, profile, menu, QR, stamps, review usage, account) and Super Admin (stores, owners, categories, template library with CSV import and bulk assign, usage/cooldown, feature flags, domains, stamps, audit, settings). Requirements: a global six-month copy cooldown enforced atomically on the backend, Google-policy-safe wording, real PNG/SVG QR codes, R2 presigned uploads, Cloudflare-for-SaaS-ready custom domains, a live mobile preview, a premium blue/white 4px-radius UI and strict tenant isolation. Seeded accounts: satasiyaprince9510@gmail.com / Prince@123132 (super) and info@amperaa.com / Prince@123123 (demo store admin). No payments and no marketing site.
User choices: MongoDB only (free Atlas 512 MB), one React app with /s/:slug, /admin and /super. R2 and Cloudflare credentials are not available yet, so those show a "configuration required" state. Build everything in one pass. Performance-focused, no paid subscriptions.

## Architecture
FastAPI (core, routes_auth, routes_public, routes_store, routes_super, routes_media, seed) + MongoDB + React 19 (storefront/, console/, console/super/). Docs are in /app/docs.

## Personas
Super Admin (platform operator), Store owner (any industry), Customer (anonymous reviewer, optional stamp member).

## Implemented (2026-10-20)
- All P1–P6 modules (see docs/MODULE_STATUS.md). E2E testing passed. Post-test fixes: cooldown identity is kept when a template is edited, regex escaping, resolve guard, rewards flag on claim, expiry check on redeem, 404 when removing an owner that does not exist, thumbnail sizing, faster charts.

- 2026-10-20: Image uploads switched to built-in Emergent object storage (logo, cover, favicon, menu). Images are checked and converted to WebP on the server, served publicly through the API, and deleted images are hidden rather than erased. R2 is still supported when its credentials are set. Tested end to end (iteration_2).

## Backlog
- v3 upgrade (see docs/AMPERAA_V3_MASTER_PLAN.md and AMPERAA_V3_PROGRESS.md). Session 1 done: seed password safety, credentials removed from tests, EN/HI/GU library + language pill, customer header icons, Amperaa attribution, store-bounded custom date filter, specification.txt (hosting).
- v3 next: Google sign-in (needs a client ID), AI review drafts, multi-image catalogs + deep links, plans/entitlements, loyalty/feedback/offers, Razorpay, Google Business Profile.
- P0: add Cloudflare for SaaS credentials and reverse-proxy setup for custom domains
- P1: AlertDialog/DatePicker polish instead of native confirm/date inputs; keep the review state when the viewport crosses the breakpoint
- P2: multi-language templates UI, gallery section on the customer page, Lighthouse measurement
