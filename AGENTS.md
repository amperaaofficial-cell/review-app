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
Check the feature-branch Vercel deployment before merging to `main`, then verify
the production deployment after pushing `main`. Do not call a deployment successful
based only on a successful Git push.

Do not commit, push, merge, or deploy without authorization in the current task.
Preserve uncommitted work. Do not commit environment files, credentials, local
browser-test artifacts, build output, or dependency caches.
