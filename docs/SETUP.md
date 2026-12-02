# Amperaa Review — Setup

## Stack
- Frontend: React 19 (CRA + craco), Tailwind, shadcn/ui primitives, TanStack Query, Axios, React Hook Form + Zod, Recharts, qrcode.react
- Backend: FastAPI (Python), Motor (MongoDB), Argon2 password hashing, PyJWT httpOnly cookie sessions
- Database: MongoDB (works with a MongoDB Atlas free M0 512 MB cluster)

> The original brief asked for NestJS/PostgreSQL/Prisma/Vite. The owner chose MongoDB only; the platform runs React + FastAPI. All features were built on that stack.

## Environment (backend/.env)
| Key | Purpose |
|---|---|
| MONGO_URL, DB_NAME | MongoDB connection (Atlas URI in production) |
| CORS_ORIGINS | Comma-separated allowed origins (platform URL) |
| JWT_SECRET | 64-char random secret |
| SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD | Seeded Super Admin (rotate before public launch) |
| DEMO_ADMIN_EMAIL / DEMO_ADMIN_PASSWORD | Seeded demo store owner (remove in production) |
| R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL | Cloudflare R2 uploads (free tier: 10 GB, 1M class-A ops/month) |
| OPENAI_API_KEY, AI_MODEL | Optional direct AI drafting; no key is needed for library reviews |
| CF_API_TOKEN, CF_ZONE_ID, CNAME_TARGET | Cloudflare for SaaS custom hostnames |

Frontend: `REACT_APP_BACKEND_URL` = platform origin.

## Run
- Backend: `uvicorn server:app --host 0.0.0.0 --port 8001`. Indexes + seed run on startup (idempotent).
- Frontend: `yarn start` / `yarn build`.
- Tests: `cd backend && pytest tests -q` (API_URL env optional).

## Cloudflare R2
1. Create bucket, enable a public custom domain (e.g. `media.yourdomain.com`) → `R2_PUBLIC_URL`.
2. Create an R2 API token (Object Read & Write, this bucket only).
3. Add CORS rule on bucket: AllowedOrigins = your platform + custom domains, AllowedMethods = PUT, GET, AllowedHeaders = Content-Type.
Browser resizes to WebP (full + 400px thumb) and PUTs via 5-minute presigned URLs; API verifies the object (HEAD) before saving metadata in `media`.

## Custom domains
1. Super Admin → Custom domains → add hostname for a store.
2. Customer creates DNS: `TXT _amperaa.<host>` = token, `CNAME <host>` → `CNAME_TARGET` (your Cloudflare for SaaS fallback origin).
3. Verify: checks TXT; if CF creds exist, creates/polls the custom hostname; marks **active** only when `https://<host>/api/health` answers from this app.
4. Reverse proxy must forward `/api/*` on the custom host to the backend (same-origin cookies) and everything else to the frontend build.

## Production checklist
- Rotate seeded passwords, set strong JWT_SECRET, restrict CORS_ORIGINS.
- Use Atlas (replica set) — atomic single-document operations already guarantee cooldown/stamp safety.


## Local branding and provider cleanup

The login page uses `frontend/public/amperaa_logo/amperaa-tilt-logo.svg`; the tab uses the supplied SVG favicon and the title **Amperaa Review**. Frontend builds use standard CRACO configuration without editor-injection or runtime tracking scripts.

Image uploads require complete `R2_*` configuration. Direct staff uploads and customer feedback uploads convert images to WebP before storing full/thumbnail objects in R2. Public image URLs are served from `R2_PUBLIC_URL`.

AI drafting is optional and uses `OPENAI_API_KEY` plus `AI_MODEL` directly. Missing credentials hide AI drafting on public pages while preserving library reviews. No credentials are included in source. Daily scheduling must be configured on the deployment host against the existing authenticated `/api/cron/daily` endpoint.

Local verification: 208 frontend tests and 149 selected backend regressions pass. Both development compilation and the production build succeed. Isolated desktop/mobile browser checks cover branding assets, cache upgrades, analytics and table scrolling. No deployment was performed.
