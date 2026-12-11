# Security sign-off · M6-T7 (retroactive)

Reviewed: PR #145, squash commit `5b7f340` (`.github/workflows/security.yml`, `infra/zap/check_alerts.py`,
`infra/security/*`, `nightly.yml`, `ci.yml`). PR #145 merged without security-reviewer sign-off; this
review is retroactive. Follow-up fix: this PR (`fix/m6-t7-security-followups`).

**Verdict: APPROVED (no critical or high findings; one medium fixed here; two items carried to G2).**

## Review areas

| Area | Result |
|---|---|
| Permissions and secrets | Top-level `contents: read`; no `pull_request_target`; no repo secrets used. Triggers are tags, dispatch, `workflow_call` only. All third-party actions pinned by SHA. Seed password generated per run, masked, never printed. |
| Untrusted input in expressions | Only `steps.*.outcome` (fixed enum, passed via `env`) and `vars.*` (maintainer-controlled, used in `env`/`with`, never interpolated into a `run` body). No event/PR/branch text reaches a shell. |
| ZAP gate | Correct: each step is `continue-on-error` and its outcome is folded into the gate; a failed scan fails the gate; absent report fails (`-f` checks); `check_alerts.py` exits 2 on unreadable report or empty `site` and 1 on any riskcode 3. Self-tests (10) pass. Staging gate additionally rejects `skipped`. |
| CSP/HSTS | `check_headers.sh` fails closed (no headers means failure), covers HSTS age and includeSubDomains, CSP baseline directives, wildcards, scheme sources, `unsafe-eval`. `script-src 'unsafe-inline'` is a warning only (known Next.js limitation; nonce CSP is future work). |
| PII scan | Runs before ZAP so scanner payloads are not in the logs; reports file:line and rule only; known-value needles include the seed password and test emails. `exercise.sh` asserts statuses, so a vacuous run cannot pass. Per-(email, IP) rate limit (5/min) is not tripped by the traffic. |
| release-auth | Runs `tests/security` (T-AUTH-6 matrix, policy, schemathesis auth fuzz), `test_auth_http.py` and `test_login_service.py` (T-AUTH-8), and web `src/server`, `src/auth` (T-AUTH-4, T-AUTH-7), against real Postgres with `REQUIRE_INTEGRATION=1` (no silent skips) and a non-superuser runtime role. |
| Staging job, unconfigured | Without `API_URL`/`WEB_URL` it emits a warning and a summary line and passes (spec D8). Nothing is scanned. |

## Plan M6-T7 requirement check

| Requirement | Status |
|---|---|
| ZAP baseline web, 0 High | Met on the compose stack; staging when configured |
| ZAP API scan, 0 High | Met (unauthenticated; authorization is covered by schemathesis) |
| schemathesis auth fuzz as release job | Met (`release-auth`) |
| gitleaks / pip-audit / pnpm audit clean | pip-audit and pnpm audit in `release-audits`; gitleaks (full history) runs in `ci.yml` on every PR and push to main |
| CSP/HSTS verification | Met |
| Log PII scan | Met (compose stack; staging logs unreachable from CI) |
| Re-run T-AUTH-6, -4, -7, -8 | Met |
| Security-reviewer sign-off recorded | Met by this document |

## Findings

| # | Severity | Location | Finding | Status |
|---|---|---|---|---|
| 1 | Medium | `.github/workflows/security.yml` (both ZAP scans, staging API scan) | Scanner image used the floating `ghcr.io/zaproxy/zaproxy:stable` tag (baseline action default and two `docker run` calls). A scanner update could change results or break the gate with no repo change, and an unpinned image is a supply-chain exposure in a job that runs on release tags. Exploit: a compromised or regressed upstream tag silently passes or fails the 0-High gate. | Fixed: `ZAP_IMAGE=ghcr.io/zaproxy/zaproxy:2.16.1`, used by all three scans (`docker_name` for the action). Bump deliberately. |
| 2 | Info | `staging` job | Passes green when the staging environment variables are absent; on a release tag this is indistinguishable from a pass in the checks list. | Carried to G2: `TEST_REVIEW_REPORT.md` must state staging ZAP and header checks were not run until D8 variables exist. |
| 3 | Info | `release-audits` | No gitleaks on tag runs (covered by `ci.yml` on the merge commit). | Accepted. |
| 4 | Info | `check_headers.sh` | Fails only on the listed headers; `unsafe-inline` in `script-src` remains a warning. | Accepted; tighten with `STRICT_CSP=1` when nonces land. |

No critical or high findings are open. Not verified here: an actual run of `security.yml` (it had never
executed on main at review time); first nightly or manual dispatch should be confirmed green.
