# Staging on Vercel and Supabase (M6-T9)

Owner's choice for **staging only** (2026-12-31): Vercel for the web app and API, and the existing
Supabase project `bloom` for Postgres and photos. Production hosting (spec D8) is still undecided
and still waits for G2. The Fly/webhook pipeline in `../README.md` is unchanged.

## Shape

- One Vercel project, two services (`/vercel.json`): `web` (Next.js) and `api` (the same
  `apps/api/Dockerfile` image as everywhere else, so no `app/testing`).
- **The API has no public route.** Only `web` can call it, through a service binding that sets
  `API_BASE_URL`. That is why `TRUSTED_PROXIES` may list private networks: adding a public rewrite
  to `api` would need that setting reviewed first (D10 M-7).
- `bloom` also holds other products' tables. InsmartFix gets its own schema, `insmartfix`, and two
  roles with no grants anywhere else (`provision.sql`). Its tables are not in `public`, so
  Supabase's auto-generated REST API does not expose them.
- Pushing to GitHub deploys nothing. A deploy is an explicit `vercel deploy --prod`.

## First-time setup

1. Check what `PUBLIC` can reach in the Supabase project, because both roles inherit it: no
   `CREATE` on a schema, no other product's table, no callable `SECURITY DEFINER` function. Checked
   on `bloom` 2027-01-01: clean (its two such functions are triggers). Then apply `provision.sql`
   as `postgres`; it aborts if a role could create objects elsewhere.
2. `setup.py secrets --project-ref <ref> --pooler-host <host> --origin https://<project>.vercel.app`
   writes `.env.staging.local` and prints two `ALTER ROLE` statements. Apply them too.
3. In Supabase: create a **private** bucket `insmartfix-staging` and an S3 access key pair, then
   run `setup.py s3` and paste the pair at the hidden prompts.
4. `npx vercel@69.10.0 login`, then `npx vercel@69.10.0 link` to the staging project.
5. `setup.py push-env`
6. The site is behind Vercel Authentication. For the smoke test, create a "Protection Bypass for
   Automation" secret in the project settings and store it with `setup.py bypass`.

Run `migrate` and `seed` from a trusted network: the connection is encrypted but the server
certificate is not verified yet. Production needs `sslmode=verify-full` with Supabase's CA.

### After the first deploy

Log in once from a browser and check that the login rate limit saw your real address: the table
`insmartfix.auth_attempts` must hold a `bucket` for it. If it does not, all users share one
rate-limit bucket; correct `TRUSTED_PROXIES`.

## Each deploy

```
infra/deploy/vercel/setup.py migrate
infra/deploy/vercel/setup.py seed          # first time, or when fixtures change
npx vercel@69.10.0 deploy --prod
infra/deploy/vercel/setup.py smoke
```

Rollback: `npx vercel@69.10.0 rollback`, then `setup.py smoke`. No database rollback, as in
`../README.md`.

## Known differences from a container host

- **Photos over about 4.5 MB are refused** by Vercel before they reach the app; the spec allows
  10 MB (FR-7.7). The web app normally shrinks photos well below that first.
- **Idle instances stop**, and the 15-second expiry sweeper (FR-5.2) with them. Offers still expire
  on read, so users never see a stale one.
- **The mobile app cannot use this staging**, because the API is private.
- **No k6 or ZAP runs here:** Vercel's fair-use rules exclude load and penetration testing without
  authorization. Those G2 criteria stay open.
- Both services share the project's environment variables, so the web server's process also holds
  the database URL, JWT secret and storage key. Acceptable for test data; separate them before
  production.
- A Supabase S3 key reaches **every** bucket in the project. `bloom` had none when this was set
  up; do not add another product's private files to it while this key exists.
