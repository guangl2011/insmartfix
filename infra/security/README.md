# Security pass tooling (M6-T7)

Workflow: `.github/workflows/security.yml` (release tags, manual, and nightly via `nightly.yml`).

| Piece | What it checks |
|---|---|
| `infra/zap/check_alerts.py` | Gate on ZAP JSON reports: 0 High alerts (TEST_PLAN §8.4). A missing report fails, it is not a pass. |
| `check_headers.sh <url>` | HSTS (>= 6 months, includeSubDomains), CSP (default-src/object-src/base-uri/frame-ancestors, no wildcard, no `unsafe-eval`), nosniff, X-Frame-Options, Referrer-Policy, no X-Powered-By. `script-src 'unsafe-inline'` is a warning (Next.js bootstrap; nonce CSP is future work), a failure with `STRICT_CSP=1`. |
| `exercise.sh` | Good/bad logins, bad bearer, malformed body, authenticated reads, through API and web BFF, so the logs have content. |
| `pii_scan.py` | Emails, JWTs, bearer tokens, credential assignments and known values (`SCAN_NEEDLES`) in logs. Prints file:line and the rule, never the value. |
| `test_checks.py` | Self-test of the three scripts; runs in CI. |

Jobs: `stack` (compose stack: ZAP web baseline + ZAP API scan from `/openapi.json`, headers, log
PII scan), `staging` (ZAP + headers; warns and passes unless `API_URL` and `WEB_URL` exist in the `staging`
environment), `release-auth` (T-AUTH-6 incl. schemathesis, T-AUTH-4, T-AUTH-7, T-AUTH-8 against
Postgres), `release-audits` (pip-audit, pnpm audit; gitleaks runs on every PR in `ci.yml`).

Limits: the ZAP API scan is unauthenticated, so it mostly sees 401s; authorization coverage is the
job of the schemathesis auth fuzz. Staging log PII cannot be scanned from CI.
