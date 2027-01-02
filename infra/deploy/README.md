# Staging deploy and rollback (M6-T9)

> Current staging target: Vercel and Supabase, see [`vercel/README.md`](vercel/README.md). The
> pipeline below is for a container host and stays off until its secrets exist.

Workflow: `.github/workflows/deploy-staging.yml`. Production stays a stub in `deploy.yml` until G2.
Spec D8 (hosting) is undecided, so the host step is a small provider switch (`fly` or `webhook`).
Everything below is **unexercised against a real host**: the scripts and the no-op gate are
verified offline only (`infra/deploy/selftest.sh`, actionlint, shellcheck). The rollback rehearsal
(LAUNCH_PLAN §4, TEST_PLAN §8.7) has **not** been done; its record goes in the table at the end.

## What happens on a deploy

`main` is green in CI (or an RC tag `v*-rc.N` is pushed on a commit whose CI run passed, or someone runs the workflow by hand):

1. `gate` checks the `staging` environment holds every secret and variable listed below. If any
   is missing it prints their names (never values) and every later job is skipped: the run is
   green and nothing is deployed.
2. `images` builds `api` (default Dockerfile stage `runtime`, no `app/testing`) and `web`, and
   pushes `ghcr.io/<owner>/<repo>/{api,web}:<commit-sha>`. The tag is always the full commit SHA.
3. `migrate` runs `alembic upgrade head` with the **new** api image as the schema owner
   (`infra/deploy/migrate.sh`). Migrations are expand/contract, so the previous image still runs
   on the migrated schema; there is no DB rollback.
4. `seed` runs `make seed ENV=staging` (TEST_PLAN section 5 fixtures; idempotent; refuses
   `ENV=production`). Set variable `STAGING_SEED=false` to skip it.
5. `deploy` records the live tag, points api and web at the new tag (`deploy.sh`), runs the smoke
   (`smoke.sh`: `/v1/readyz`, web `/api/healthz`, HSTS + CSP on the web, and the seeded login when `SMOKE_LOGIN=1`, i.e. unless `STAGING_SEED=false`),
   and records the result as a GitHub deployment (task `image-tag`).
6. If the smoke fails, the job redeploys the previous successful tag automatically
   (LAUNCH_PLAN §4) and the run is marked failed.

The runner needs network access to the staging database (managed Postgres with an allow-list or
a proxy the runner can reach). That is a hosting-side decision under D8.

## Rollback: redeploy the previous image tag

One command, no DB rollback:

```
# GitHub UI or CLI: Actions -> "Deploy staging" -> Run workflow -> action=rollback
# (image_tag blank = the tag before the live one; or paste a full commit SHA)
gh workflow run deploy-staging.yml -f action=rollback            # previous tag
gh workflow run deploy-staging.yml -f action=rollback -f image_tag=<40-char sha>
```

Or from a shell with the staging environment exported:

```
GH_TOKEN=... GITHUB_REPOSITORY=owner/repo IMAGE_REPO=ghcr.io/owner/repo infra/deploy/rollback.sh [sha]
```

`rollback.sh` finds the target (`record.sh previous staging 1`), refuses anything that is not a
40-hex SHA, checks both images exist in the registry, redeploys, runs the smoke, and the workflow
records the target as the live deployment. Forward-only schema changes must stay backward
compatible with the previous image for this to hold; a contract (drop/rename) migration ships in a
later release than the code that stops using the old shape.

## Required configuration (GitHub environment `staging`)

Secrets: `DEPLOY_TOKEN`, `DATABASE_URL` (runtime role `insmartfix_app`), `MIGRATIONS_DATABASE_URL`
(schema owner), `JWT_SECRET` (>= 32 chars), `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`, `SEED_PASSWORD` (>= 12 chars). Provider `webhook` also needs secrets
`DEPLOY_HOOK_API_URL` and `DEPLOY_HOOK_WEB_URL`.

Variables: `DEPLOY_PROVIDER` (`fly` or `webhook`), `API_URL`, `WEB_URL`, `APP_ORIGIN` (https public
origin of the web). Provider `fly` also needs `FLY_API_APP` and `FLY_WEB_APP`. Optional:
`TRUSTED_PROXIES`, `TRUSTED_PROXY_HOPS`, `STAGING_SEED`.

The GHCR packages must be pullable by the host (make them public, or give the host a pull token);
that is a provider-side setup step.

## Scripts

| Script | Purpose |
|---|---|
| `migrate.sh <sha>` | `alembic upgrade head` in the api image |
| `deploy.sh <sha>` | point api + web at a tag (providers `fly`, `webhook`) |
| `smoke.sh` | health, security headers, optional seeded login |
| `record.sh` | record/list live tags via the GitHub Deployments API |
| `rollback.sh [sha]` | redeploy a previous tag, then smoke |
| `selftest.sh` | offline checks of the above (also run in CI) |

## Rehearsal record (TEST_PLAN section 8.7)

| Date | Live tag | Rolled back to | Smoke before | Smoke after | Run |
|---|---|---|---|---|---|
| not yet rehearsed: blocked on D8 hosting account | | | | | |
