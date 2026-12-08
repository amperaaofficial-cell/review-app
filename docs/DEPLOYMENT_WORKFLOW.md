# Development and production on separate Vercel projects

## Active Vercel setup

Both projects use `amperaaofficial-cell/review-app` through the GitHub integration:

| Project | Automatically deployed branch | Application origin | Database |
| --- | --- | --- | --- |
| review-app-development | development | https://review-app-dev.amperaa.com | amperaa_staging on the separate development cluster |
| review-app | main | https://ai-review-app.amperaa.com | Existing production database |

Merging changes into `development` triggers the development project's deployment.
Merging the tested development commit into `main` triggers the existing production
project. Verify CI and the actual staging deployment before authorizing promotion;
a successful push does not prove a successful deployment. Keep staging's Vercel
authentication protection enabled because its database contains a production copy.
Project creation and branch configuration alone do not mean staging is ready.

Staging requires a fresh JWT secret and a MongoDB user with only `readWrite` on
`amperaa_staging`. Never upload an Atlas Admin credential. Set ENVIRONMENT=production,
DEPLOYMENT_TARGET=staging, AUTH_COOKIE_SECURE=true, DB_NAME=amperaa_staging and the
explicit `/amperaa_staging` URI path. Set CORS_ORIGINS, PUBLIC_APP_ORIGIN and
FRONTEND_URL to the staging HTTPS origin. An empty REACT_APP_BACKEND_URL keeps API
requests on that same origin. Configure these values for both production and preview
environments of the development project; Vercel's environment name does not change
the application's staging target.

Local `backend/.env` may select the staging database with development/local runtime
settings and localhost origins. Keep it ignored. Integration isolation also applies
when DB_NAME=amperaa_staging locally: live payments are rejected, recovery email needs
a test recipient, and copied Google connection tokens are blocked until a separate
staging OAuth connection is established. Do not copy production provider credentials.

The database copy is a point-in-time snapshot, not continuous replication. Retain
its encrypted verification receipt and backup privately. TTL definitions are retained
in the snapshot but are not activated on the copy, preserving expired records.
See `backend/migrations/README.md` for the additive clone tool.

Before deploying upgraded code to the production project, verify explicit
ENVIRONMENT=production, DEPLOYMENT_TARGET=production, AUTH_COOKIE_SECURE=true and
exact HTTPS production origin settings. Preserve its database, provider credentials
and JWT secret. Deployment does not authorize reset, seeding or maintenance.

The Render Blueprint below is an alternative deployment configuration. It is not
the active staging target. Historical setup results below describe the earlier
Render preparation and are not evidence of a live Vercel staging deployment.

## Branches and production base

The verified GitHub production base for this setup is
`20c7cb67344c720a8773ab7c21af0ead09d3fbd8`. Local main and live GitHub main matched
before development was created. The local backup reference is
`backup/production-before-development-20261204`.

`main` remains production. `development` contains the performance/security upgrades
and the new staging workflow. No main push, merge, production migration, production
deployment, Vercel project/environment edit or production database access was made
as part of this setup. Existing Vercel configuration was preserved exactly as it
was at the start of this task, including the security changes from earlier local
implementation phases. CRA remains the production frontend build; Vite stays separate.

The existing GitHub remote is named **github**:
`https://github.com/amperaaofficial-cell/review-app.git`. **origin is Bitbucket**.
The owner explicitly selected `github/development`; remotes were not repointed and
Bitbucket was not pushed. Use explicit remote/refspec commands:

```powershell
git switch development
git status
git add <reviewed-source-files>
git var GIT_AUTHOR_IDENT
git var GIT_COMMITTER_IDENT
git commit -m "Describe the change"
git push github development:development
```

Author and committer must both remain `amperaaofficial-cell` /
`amperaaofficial@gmail.com`, configured locally to this repository. Verify the
authenticated GitHub account before pushing. Never force-push or reset/clean away
local work. Never automatically approve or merge a PR.

## Environment contracts

### Permission UI compatibility

Homepage photo editing is available in Super Admin → Stores → Configure and
Store Admin → Profile & branding, under **Homepage gallery**. Both use the existing
store `gallery` array and the existing branding permissions and upload service.
Save changes publishes the ordered photo list; an empty list removes the strip.
An explicitly hidden Gallery section remains hidden in Homepage & sharing.
Older stores without a Gallery section show it automatically once photos exist.
No migration or startup database operation is required for this editor on staging
or on the separate production database after an authorized production release.

The Store Admin navigation and Super Admin permission matrix share tab labels.
Profile & branding is one displayed row that updates both existing `profile` and
`branding` keys; older locks on either key remain enforced for the combined group.
QR codes and Dynamic QR retain their shared `qr` permissions, shown on both named
rows. Turning View off hides the affected tabs, redirects direct admin URLs to
the dashboard, and denies all module actions at the API.

This change requires no database migration, reset, or startup backfill. Existing
production and staging permission records are read directly; the same code works
with either deployment's own database when that deployment is updated. Deploying
development does not change production data or deploy the production server.

| Runtime | ENVIRONMENT | DEPLOYMENT_TARGET | Database |
| --- | --- | --- | --- |
| Local development | development | local | Explicit local test database or isolated amperaa_staging |
| Vercel staging (Render alternative) | production | staging | amperaa_staging, separate restricted credentials |
| Existing Vercel production | production | production | Keep its existing production URL/name/data |

Only the exact ENVIRONMENT values `development` and `production` are accepted.
There is no ENVIRONMENT=staging. Local mode defaults to development/local when the
variables are absent for backward compatibility. Public Render/Vercel runtimes
require explicit production security mode and an explicit deployment target.
This code permits Render only with the staging target. These settings do not
automatically provision databases or accounts.

Examples are documentation, not live configuration:

- `backend/.env.example`: local setup.
- `backend/.env.staging.example`: new staging-only values.
- `backend/.env.production.example`: shows required names; **do not overwrite
  existing Vercel production values or rename its database**.
- `frontend/.env.staging.example`: public same-origin API configuration.

Private .env files remain ignored/untracked and preserved on disk. Never copy an
old populated archive into Render. Never put secrets in any REACT_APP_* variable.
Use `python tools/package_source.py --output .cache/release-source.zip` for a
checked source distribution; do not ZIP the entire working directory.

## Staging database and integrations

Before importing the Blueprint, create a **new isolated Atlas database/cluster or
project**, database `amperaa_staging`, and a new database user with only `readWrite`
on that database. Add only the required staging network access. Do not change the
production cluster, user, allowlist, credentials or records.

Both DB_NAME and the MONGO_URL database path must select amperaa_staging. Production
or missing database paths are rejected before MongoDB client construction. URI
authentication can use admin or amperaa_staging as authSource, never production.
Startup checks the actual authenticated privileges and rejects wildcard, cluster,
other-database or unauthenticated access. It also requires a replica set/Atlas
topology for transactions. If a provider restricts privilege introspection, startup
fails closed; investigate the staging account instead of removing the guard.

Generate a new JWT_SECRET for this staging backend. Never copy the production
JWT secret. Optional integrations start disabled:

- Razorpay: only a new `rzp_test_*` key pair; separate staging webhook secret.
- Email: separate test credentials/sender and a single STAGING_EMAIL_RECIPIENT.
  Recovery mail is routed only to that test inbox, regardless of the account email.
- R2: separate bucket-scoped credentials and the isolated `amperaa-staging` bucket.
  Partial storage configuration or another bucket is rejected.
- Google/AI: configure separate approved staging accounts/clients only when needed.

The runtime cannot prove who owns an external API credential or whether an old
archive was shared. Use separate provider credentials and restrict access to any
authorized production-data copy, including its private backups.

## Render dashboard setup (manual; not performed by this task)

Connect Render to the existing GitHub repository through the Git provider
integration. Import **render.yaml from development**, using new service names and
confirming that no existing service is being edited. Blueprint creation can start
the initial deployment, so configure the isolated database and secrets first.

| Setting | Backend web service | Frontend static site |
| --- | --- | --- |
| Name | amperaa-staging-api | amperaa-staging-web |
| Branch | development | development |
| Root directory | backend | frontend |
| Runtime | Python 3.12.10 | Node 24.20.0, static |
| Build | pip install -r requirements.txt | corepack enable && corepack yarn install --frozen-lockfile --non-interactive && corepack yarn build |
| Start/output | uvicorn server:app --host 0.0.0.0 --port $PORT --no-proxy-headers | build |
| Health | /api/ready | Static asset/SPA checks |
| Automatic deployment | After CI Checks Pass | After CI Checks Pass |

Supply MONGO_URL, PUBLIC_APP_ORIGIN and CORS_ORIGINS in the backend's secret/config
dashboard. Origin values must exactly equal the new HTTPS frontend URL. Keep Secure
cookies enabled. The Blueprint declares free compute for preparation; verify that
the selected workspace offers it before creating services. No paid resource was
created by this task.

The static frontend uses an empty REACT_APP_BACKEND_URL, which selects its own
origin. Its first rewrite proxies `/api/*` to
`https://amperaa-staging-api.onrender.com/api/*`; the final `/*` rewrite serves
`/index.html` for React Router. If Render assigns a different backend URL, update
the proxy destination before using the site. Do not point it at production. This
same-origin arrangement preserves host-only Secure/HttpOnly/SameSite=Lax cookies;
do not weaken cookie policy to work around separate onrender.com hosts.

After the first staging deploy, verify POSTs, Set-Cookie forwarding, logout, receipt
polling/SSE and SPA deep links on the actual Render edge. Local tests and official
schema validation do not prove edge behavior. The backend disables implicit proxy
header trust; configure TRUSTED_PROXY_CIDRS only after verifying actual trusted
proxy hops. Do not trust arbitrary forwarded headers or use a wildcard CIDR.

References: [Render Blueprint configuration](https://render.com/docs/blueprint-spec),
[rewrites](https://render.com/docs/redirects-rewrites),
[CI-gated deployment behavior](https://render.com/docs/deploys#integrating-with-ci).

## Explicit maintenance and synthetic accounts

No build/start command runs maintenance or seeds accounts. In a separately approved
staging shell with the restricted staging environment configured, run from backend:

```sh
python maintenance.py
python maintenance.py --apply
python seed_staging.py
# Set a new strong STAGING_SEED_PASSWORD through the secret dashboard first.
python seed_staging.py --apply
```

Maintenance is additive, leased and checkpointed. Synthetic seeding preserves
existing fixture values/passwords on repeat runs. It creates only a sample cafe,
menu item, five sample review templates, QR and booking, plus these synthetic logins:

- staging-super@example.com
- staging-owner@example.com
- staging-customer@example.com

Their initial password comes only from STAGING_SEED_PASSWORD (at least 16 characters,
never a production password). Store it privately; no password is printed or committed.
Legacy production migration/reset tools refuse staging before reading environment
files. Do not use them or maintenance --seed as a staging reset mechanism. Do not
copy production records. No production maintenance is authorized by these examples.

## CI and reviewed promotion

`.github/workflows/ci.yml` runs on development pushes and PRs to main/development.
It has read-only repository permissions, pinned official actions, no provider
credentials and no deploy/merge steps. Jobs run frontend tests/CRA build and isolated
backend regressions on a disposable MongoDB replica set. The runner refuses remote
database URLs. Five historical shared-HTTP suites are explicitly excluded; current
API/security/tenant behavior is exercised by isolated tests instead.

Render waits for detected checks when autoDeployTrigger=checksPass. No checks or a
failed check keeps deployment closed. It can also consider other check providers;
if a Vercel Preview check blocks staging, investigate that check with the owner.
Do not bypass CI or promote a preview to production.

An owner must inspect/configure the main branch rules in GitHub: require a reviewed
PR, require the two CI checks, prevent force pushes/deletions and choose reviewer/
admin-bypass policy. The read-only branch-protection API returned HTTP 403 during
setup, so enforcement could not be verified or changed. Required check names are
`Frontend tests and CRA build` and `Backend isolated regressions`.

For each subsequent change:

1. Make code changes on development.
2. Commit and push to github/development.
3. CI passes and the development Vercel project deploys the exact staging commit.
4. Run customer, admin and super-admin tests against staging.
5. Verify security and database/user isolation.
6. Verify schema, index and database compatibility; keep maintenance explicit.
7. Have the owner approve that exact staging commit.
8. Create a PR with base main and head development.
9. Review the diff, test results, migration/rollback notes and deployment settings.
10. Merge only after explicit human approval; never auto-approve or auto-merge.
11. The existing Vercel project deploys the updated main; verify production afterward.

Keep the existing production project's branch **main** and the separate development
project's branch **development**. Verify their repository links and branch settings
before relying on automatic deployment. Do not alias a staging deployment onto the
production domain.

## Verification recorded during setup

- Local/main/live GitHub production base matched the full SHA above; development
  was created from it with all existing application changes preserved.
- GitHub account amperaaofficial-cell and repository push permission verified.
- Render's official JSON schema passed; GitHub workflow passed actionlint.
- 294 backend tests and 52 subtests passed against a new authenticated local replica;
  237 frontend tests/41 suites and the same-origin Render CRA build passed.
- A real readWrite-only staging user was accepted; broader credentials were rejected.
  Production-mode stage startup made no schema/data changes. Explicit maintenance
  and synthetic seed each ran twice successfully on isolated test data. Secure
  login/logout, bootstrap and readiness passed with providers disabled.
- No production database was contacted. Actual Atlas/Render resources, edge behavior,
  branch-rule enforcement and Vercel project settings remain owner dashboard steps.

The development commit/push and its GitHub CI result are reported separately after
execution. Earlier local-only notes in the implementation/audit describe earlier
phases; this workflow setup separately authorizes the development commit/push.
