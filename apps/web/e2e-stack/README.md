# e2e-stack

Harness for running the web Playwright suite against a **stack** (the compose stack in CI, or a
ring) instead of a server Playwright starts itself. M6-T8, NFR-8.

| File | What |
|---|---|
| `../playwright.stack.config.ts` | Config for a running stack: `E2E_BASE_URL` required, one worker, `ignoreHTTPSErrors` for localhost only. `E2E_ENGINES=all` adds Firefox, desktop Safari (WebKit) and Edge to Pixel 7 / iPhone 14 / desktop Chrome. `E2E_PHASE=read\|mutating` splits the files (below). |
| `tls-proxy.mjs` | Self-signed https front on `:3443` for the web server on `:3000`. |
| `stack.sh up\|reset` | Compose stack up (or wiped and up again) with `APP_ORIGIN=https://localhost:3443` passed through the environment (infra/.env is not edited), then seeded. `reset` deletes the volumes, so outside CI it needs `STACK_RESET_OK=1`. Needs `SEED_PASSWORD`. |
| `skip-report.mjs` | Turns the Playwright JSON reports into a failed / flaky / skipped list for the job summary. |

## Why https locally

The session cookie is `__Host-` plus `Secure`. Chromium and Firefox accept `Secure` cookies on
`http://localhost`; WebKit does not, so on plain http nobody can sign in on the iPhone 14 project
and the signed-in tests had to be skipped there. The TLS front gives every browser an https origin.
The BFF's CSRF check compares `Origin` to `APP_ORIGIN`, so the stack sets
`APP_ORIGIN=https://localhost:3443` (the compose file keeps the Host-origin opt-out, but
`APP_ORIGIN` wins). It is for e2e and local stacks only.

Local use:

```sh
export SEED_PASSWORD="$(openssl rand -hex 16)"
apps/web/e2e-stack/stack.sh up
pnpm --filter @insmartfix/web e2e:tls &        # https://localhost:3443
E2E_BASE_URL=https://localhost:3443 pnpm --filter @insmartfix/web e2e:stack
```

## Smoke against any ring (LAUNCH_PLAN §3)

`smoke.spec.ts` holds the flow login, inbox, open, accept, arrive, complete as one test tagged
`@ring-smoke`. It is not tagged `@smoke` on purpose: `@smoke` is the per-PR gate and runs on three
projects at once, while this test uses up an offer.

```sh
E2E_BASE_URL=https://<ring> E2E_EMAIL=<smoke account> SEED_PASSWORD=<its password> \
  pnpm --filter @insmartfix/web e2e:smoke:ring -- --project=pixel7
```

Against a stack or ring it never skips: no offer to accept is a failed smoke. Without `E2E_BASE_URL` (the default mock run) it is skipped.

## Phases and skips

A stack has two or three live offers, and the specs that decline, accept or advance use them up, so
the nightly resets and reseeds between phases: smoke, then `E2E_PHASE=read`, then
`E2E_PHASE=mutating`. Specs still skip when their data is gone; the job summary lists every skipped,
flaky and failed test per project, because a skip is a coverage gap, not a pass.
