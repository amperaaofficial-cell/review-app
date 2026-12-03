# Amperaa Review

A React and FastAPI application for customer reviews, store pages, QR codes, catalogs and loyalty.

- **Frontend:** React 19, CRA/CRACO, Tailwind and TanStack Query.
- **Backend:** FastAPI and MongoDB.
- **Media:** Cloudflare R2 through the `R2_*` environment settings.
- **Optional AI drafting:** direct OpenAI Responses API; requires `OPENAI_API_KEY` and `AI_MODEL`. Without these, public review pages use the template library.

See [Local setup](docs/LOCAL_SETUP.md), [Environment and integrations](docs/SETUP.md), and [Review analytics](docs/review-analytics.md).

Frontend commands, from `frontend/`:

```powershell
npm start
npm test -- --watchAll=false --runInBand
npm run build
```

The browser title, favicon and login logo use the Amperaa assets in `frontend/public/`. The service worker caches only same-origin static assets and clears previous application caches on activation.

Daily jobs use `/api/cron/daily`; configure an authenticated scheduler on the chosen host when enabling them. Deployment configuration lives in `vercel.json`. Deployment requires separate authorization under `AGENTS.md`.
