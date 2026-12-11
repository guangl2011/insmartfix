# k6 API load test (T-PERF-1)

`api-load.js`: login plus the read mix against the API at 50 rps. p95 < 300 ms on reads (NFR-1),
failure rate < 0.5 %. Workflow: `.github/workflows/perf.yml` (called by `nightly.yml`).

```
make up && SEED_PASSWORD=... make seed          # compose stack, TEST_PLAN section 5 accounts
SEED_PASSWORD=... k6 run -e BASE_URL=http://localhost:8000 -e DURATION=1m infra/k6/api-load.js
```

Without `SEED_PASSWORD` it only probes `/v1/readyz` and says it is not a T-PERF-1 result.

- The compose-stack run in CI is trend data (shared runner hardware). The result of record is the
  10 minute run on staging, which stays unmeasured until the hosting account exists (spec D8).
- Login has its own looser threshold (p95 < 800 ms, `LOGIN_P95_MS`): it is argon2 bound and limited
  to 5 per minute and 20 per hour per account (NFR-6), so it cannot be part of a 50 rps figure. The 800 ms value
  is a trend guard chosen by the devops agent, not a spec number.
- Accept, transition and complete are not in the mix: they consume seeded state and need a
  per-iteration fixture generator. The plan row lists them; this script does not pretend to cover them.

The `staging` job in `perf.yml` binds to the `staging` environment to read `API_URL` and
`SEED_PASSWORD`; do not add required reviewers or a wait timer to that environment, or the nightly
would wait for approval. The old repository variable `STAGING_API_URL` is no longer read.
