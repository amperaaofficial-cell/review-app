# Repository working rules

## Commit, push, and deployment identity

The user requires this identity for every commit and merge commit in this repository:

- Git author and committer name: `amperaaofficial-cell`
- Git author and committer email: `amperaaofficial@gmail.com`
- GitHub repository: `amperaaofficial-cell/review-app`, remote `github`.

Keep this configuration local to the repository. Verify `git var GIT_AUTHOR_IDENT`
and `git var GIT_COMMITTER_IDENT` before committing, including merge commits.
Do not substitute another account or email. The user's Vercel Hobby project is
linked to this GitHub identity; an unexpected author can block deployment.
Verify the authenticated GitHub account before pushing. Ask the user for access
if the required identity or deployment access is unavailable; never request that
they paste tokens or passwords into chat.

Push to the GitHub remote for Vercel deployment when the user authorizes it.
The `origin` remote is Bitbucket; do not push there unless specifically requested.
Verify CI and Vercel staging before a reviewed Pull Request from `development`
to `main`. Verify the production deployment after any separately authorized
merge/push to `main`. Do not call a deployment successful based only on a Git push.

Do not commit, push, merge, or deploy without authorization in the current task.
Preserve uncommitted work. Do not commit environment files, credentials, local
browser-test artifacts, build output, or dependency caches.

## Development and staging

Work on `development`; `main` is the protected production branch. Do not make
direct development commits on `main`, automatically approve/merge a Pull Request,
or push/deploy production without explicit authorization in the current task.
Use GitHub remote `github`; `origin` is Bitbucket and is not the staging target.

Vercel project `review-app-development` tracks `development`; `review-app` tracks
`main`. Verify each actual deployment, including readiness, before promotion.
Staging uses `ENVIRONMENT=production`, `DEPLOYMENT_TARGET=staging`, an
isolated `amperaa_staging` database and a staging-only database user/JWT secret.
Never use `ENVIRONMENT=staging`, reuse production credentials, or run legacy
production reset/migration tools on staging. Maintenance and synthetic seeding
are explicit manual operations. See `docs/DEPLOYMENT_WORKFLOW.md`.
