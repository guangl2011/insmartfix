# InsmartFix v1.0-rc1 · Test Review Report (G2)

**Commit under test:** `785e156` (`main`, "fix(web): fall back to the picked photo when WebKit cannot re-encode it (#164)")
**Date:** 2026-12-19 · **Author:** QA agent · **Branch:** `release/v1.0-rc1` · **Plan:** [`TEST_PLAN.md`](TEST_PLAN.md) §8 (exit criteria) and §9 (this report)
**Decision requested:** G2 Test Review. Nothing in this PR tags, deploys or promotes anything.

## 1 · Summary

The product code on `main` is in good shape on everything that CI can observe: the latest full nightly (all web browsers, Android, iOS, security pass, k6) is green, there are 0 failed tests anywhere, 0 open `bug` issues, and every coverage threshold in TEST_PLAN §4 is met. **The exit criteria are not all met**, and this report does not claim they are:

- Four criteria (5 visual baselines, 6 staging performance, 7 rollback rehearsal, and the staging half of 4) cannot be met yet. Staging is not provisioned (spec D8, missing deploy secrets), so no staging number, ZAP scan or rollback rehearsal exists. Android and iOS screenshots were not collected, and the web pixel-compare suite is not run by any CI workflow.
- Criterion 1 (100% of T-cases executed on every listed platform with per-case evidence) is only partly evidenced. 64 of 152 applicable T-case x platform cells have a per-test passing result; 85 more rest on "the suite that contains a test named for this ID was green", because the per-test result files (CI artifacts) could not be downloaded in this session. Three more are measured values from job logs.
- Several never-break paths have thinner evidence on mobile than on web (section 3.2).

Whether the unmet criteria block v1.0-rc1 is a product-owner call at G2. Nothing here is a failing test.

## 2 · Verdict per exit criterion (TEST_PLAN §8)

Legend: ✅ met with linked evidence · ❌ not met · ⬜ not run / not collected (with the reason).

| # | Criterion | Verdict | Evidence and notes |
|---|---|---|---|
| 1a | 100% of T-cases executed on every listed platform | ❌ | Per-test results exist for 64 of 152 applicable cells (web 30/40, Android 18/38, iOS 16/36, API 0/36, core 0/2). A further 85 cells have only suite-level evidence (section 3.1, table in section 4); 3 are job-log observations. API and core per-test results were in CI artifacts (`test-results-api`, `test-results-js`) that this session could not download. No cell is without any evidence. |
| 1b | Pass rate 100% for P0/P1-mapped cases, 98% overall, every failure triaged | ✅ for what ran | 0 failed tests in every suite of CI run [50485064646](https://github.com/guangl2011/insmartfix/actions/runs/50485064646) and Nightly run [50485083079](https://github.com/guangl2011/insmartfix/actions/runs/50485083079). Skips: 2 per web project (listed in section 3.3), 1 API (empty parametrization, benign). Caveat: this is one green run after at least 8 red nightlies (12-13 to 12-18, section 6); there is no flake history. |
| 2 | 0 open P0/P1; P2s listed with a fix plan | ✅ | No open issue carries the `bug` label (REST query, 2026-12-19). One open P2 without the label: [#142](https://github.com/guangl2011/insmartfix/issues/142). 32 open `regression` issues (#45 to #160) were auto-opened by red nightlies and are stale (section 6). Fix plan for #142 is an open product decision. |
| 3 | Coverage thresholds (§4) met | ✅ | From the CI logs (section 5): API 99.40% lines / 97.84% branches; `identity_gate` 100/100; `dispatch` 98.69/95.24; `calibration` 100/100; `packages/core` 99.81/94.66; web 94.6 lines; mobile 90.55 lines. Lint and types: JS and API jobs green. Axe: 0 serious/critical on 11 screen states (T-A11Y-1, 6 browser projects). Dependencies: 0 high/critical (21 moderate/low, section 7). Secrets: gitleaks clean. |
| 4a | Identity-gate matrix 100% green | ✅ | Security pass, release re-run job: 277 API tests passed including the T-AUTH-6 matrix, policy and schemathesis auth modules; web `src/server` + `src/auth` 83 tests passed (T-AUTH-4, T-AUTH-7). [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261112) |
| 4b | ZAP baseline with 0 high findings | ✅ on the compose stack · ⬜ on staging | Web baseline 0 FAIL, API scan 0 FAIL, `check_alerts.py`: "ZAP high-risk alerts: 0". [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261168). The staging job passed only because it skipped every step ([job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261106)); nothing was scanned on staging. SECURITY_SIGNOFF_M6-T7 item 2 required this to be stated here. |
| 4c | security-reviewer sign-off | ✅ for M6-T7 · ⬜ release-wide | [`SECURITY_SIGNOFF_M6-T7.md`](SECURITY_SIGNOFF_M6-T7.md): APPROVED, no critical/high open, retroactive for PR #145. No release-wide security pass document exists for the code merged after it (for example #148, #149, #150, #161, #164). |
| 5 | Visual baselines for every screen x state x theme x platform attached | ❌ | Web: 44 Chromium baselines committed (11 states x light/dark x mobile/desktop), linked in section 8, but the pixel-compare projects (`visual-mobile`, `visual-desktop`) are run by no workflow, so they are baselines, not a passing comparison. No WebKit or Firefox baselines. Android and iOS: Maestro `takeScreenshot` images exist only inside the `maestro-android` / `maestro-ios` artifacts, not downloadable here; not collected. Several design §10 states (loading, empty, refresh error, completion queued/success/error) have no pixel baseline. |
| 6 | NFR-1 performance numbers from staging | ⬜ | Staging k6 (10 min, 50 rps) skipped: `API_URL SEED_PASSWORD` not configured ([job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261210)). Substitutes, clearly not staging: k6 on the CI compose stack (2 min) reads p95 9.97 ms; Android cold start median 1605 ms on a CI emulator; Lighthouse assertions passed on a PR run (scores not collected). Section 7. |
| 7 | Rollback rehearsed on staging (LAUNCH_PLAN §4) | ⬜ | "Deploy staging" run [50485429852](https://github.com/guangl2011/insmartfix/actions/runs/50485429852): gate warned "hosting not provisioned"; build, migrate, seed, deploy and the manual rollback job were all skipped. Missing in the `staging` environment: DEPLOY_TOKEN, DATABASE_URL, MIGRATIONS_DATABASE_URL, JWT_SECRET, S3_ENDPOINT_URL, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, SEED_PASSWORD, DEPLOY_PROVIDER, API_URL, WEB_URL, APP_ORIGIN. |

## 3 · Results by level and platform

### 3.1 Evidence sources and how to read them

| Source | Run | What it provided |
|---|---|---|
| Nightly (workflow_dispatch on `main`, `785e156`) | [50485083079](https://github.com/guangl2011/insmartfix/actions/runs/50485083079) | Web E2E full x6 projects, Android and iOS Maestro, Security pass (called workflow), k6 (called workflow). Conclusion: success. |
| CI (push to `main`, `785e156`) | [50485064646](https://github.com/guangl2011/insmartfix/actions/runs/50485064646) | API, JS, contract drift, build, security scans, web E2E smoke, spec conformance. Conclusion: success (`ci-ok`). |
| Deploy staging (workflow_run, `785e156`) | [50485429852](https://github.com/guangl2011/insmartfix/actions/runs/50485429852) | Shows staging is unprovisioned (every step skipped). |
| Lighthouse (PR run, head `fd80be5`, not `main`) | [50483777160](https://github.com/guangl2011/insmartfix/actions/runs/50483777160) | Mobile-throttled budget assertions; the only recent run, the workflow is PR-triggered. |

How the matrix was produced. `tools/test-review-report` was run per its README. Its `--fetch-run` downloader could not be used in this session, for two independent reasons: (a) artifact zips redirect to `productionresultssa*.blob.core.windows.net`, which the session proxy does not allow (403); (b) `src/fetch.ts` calls `gh api --output`, a flag that does not exist in `gh` 2.89 (the tool needs a fix, see section 10). Job logs are retrievable, so per-test results were derived from them: Playwright line-reporter rows (`✓` passed, `-` skipped) and Maestro `[Passed]` rows were converted to JUnit files named like the CI artifacts (`playwright-nightly-<project>`, `maestro-android`, `maestro-ios`) and fed to the generator. The generator's strict output (E2E only) is Appendix A. Nothing was invented: a test that did not appear in a log has no result.

Cell codes used in section 4:

| Code | Meaning |
|---|---|
| **E** | A per-test passing result for this ID on this platform, from the nightly E2E logs. |
| **U** | No per-test result was retrievable, but a test named for this ID exists (static name scan of the repo at `785e156`) in a suite whose CI job passed with 0 failures: pytest (API), vitest (core, web, ui-web), jest (mobile). For Android and iOS this means jest on Node, not a device. This is suite-level evidence only. |
| **OBS** | A measured or counted value in a job log (named in the Note column). |
| **e2e-skip** | The E2E test was skipped. |
| `—` | Not applicable on that platform per TEST_PLAN §6. |

All 152 applicable cells carry some evidence; none is empty. 64 are E (the generator's `passed` count), 85 are suite-level (82 U, 2 U+OBS, 1 e2e-skip+U), 3 are OBS-only (the three T-PERF cells), 0 are gaps. OBS-ci / OBS-pr in the table mean the observation came from the CI compose stack / a PR run, not from staging or `main`.

### 3.2 Never-break guarantees

| Guarantee | Cases | Status |
|---|---|---|
| Completion never lost | T-COMP-3 | E on web (6 projects), Android, iOS. |
| | T-COMP-4 | E on web. Android and iOS: jest only, no Maestro flow. |
| | T-COMP-5 | E on web and Android. iOS: jest only (the Maestro flow is Android-only; the simulator cannot toggle connectivity in Maestro). |
| Stale-offer race / server-authoritative accept | T-INBOX-5 | U only on API and all three clients. There is no E2E for the race on any platform. |
| | T-DISP-1 | U only (pytest, 100-iteration property test; CI API job 630 passed). |
| Identity gate | T-AUTH-6 | OBS (277 tests in the release re-run). |
| | T-AUTH-7 | E on web, 6 projects. |

### 3.3 By level

| Level | Result | Run |
|---|---|---|
| Unit and integration, API (pytest + real Postgres + MinIO) | 630 passed, 1 skipped (`test_stubs_answer_501_envelope`, empty parameter set: no stub routes are left) | [CI API job](https://github.com/guangl2011/insmartfix/actions/runs/50485064646/job/155775201384) |
| Contract | No drift (`contracts: no drift`) | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485064646/job/155775201397) |
| Unit / component, JS | contracts 34, tokens 85, core 127, ui-web 98, web 448 (37 files), spec-conformance 16, test-review-report 19: all passed. Mobile jest 307 passed (25 suites). | [CI JS job](https://github.com/guangl2011/insmartfix/actions/runs/50485064646/job/155775201532) |
| E2E web, smoke (PR gate) | 9 passed | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485064646/job/155775201236) |
| E2E web, full nightly | pixel7 (Chromium), iphone14 (WebKit), desktop (Chromium), firefox-desktop, webkit-desktop, edge-desktop (Edge): each 79 passed, 2 skipped, 0 failed, no retry markers. | [pixel7](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261126) · [iphone14](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261115) · [desktop](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261083) · [firefox](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775260979) · [webkit](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775260942) · [edge](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261074) |
| E2E Android (Maestro, API 34 pixel_6 emulator, release APK) | 20/20 flows passed in 16m21s | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261123) |
| E2E iOS (Maestro, iPhone simulator, release build) | 18/18 flows passed in 19m56s. The simulator's iOS version is not printed in the log excerpts reviewed (workflow picks iPhone 15, else the newest iPhone). | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775260967) |
| Accessibility (axe) | T-A11Y-1: 11 screen states, 0 serious/critical, in every web project (this is E2E, not CI-only) | nightly web jobs above |
| Security | Section 7 | |
| Performance | Section 7 | |
| Resilience | T-INBOX-4/8, T-SLA-2, T-COMP-3/4/5, T-PHOTO-2 on web: passed in 6 projects (resilience phase). Android: T-INBOX-8, T-COMP-5. | nightly jobs above |

Skipped tests, every one:

- Web, all 6 projects: `completion.spec.ts` "T-PHOTO-1: a photo is added, previewed, uploaded on its own and removable; limit is 4". It calls `test.skip` when no accepted or in-progress job is available at that point of the phase; it skipped everywhere in this run, so the web E2E for T-PHOTO-1 did not exercise anything. T-PHOTO-1 on web is evidenced by vitest (`photos.test.ts`, `submit.test.tsx`) only.
- Web, all 6 projects: "T-COMP-3: the form and its draft reload while offline (needs an offline shell, #142)". A deliberate `fixme` for the desired behaviour of the known limitation. A sibling test that pins today's behaviour (browser offline page) passes; it carries the T-COMP-3 ID and is counted in the E cell for T-COMP-3 on web, alongside the genuine draft-survival tests.
- API: 1 (above).

### 3.4 Flakes

None observed in the runs reviewed: no retry or flaky markers in the Playwright logs, and Maestro reported no failed flows. This is a single run; it says nothing about stability over time.

## 4 · Traceability: T-case → platform → result

Platforms: A=API, W=web, D=Android, I=iOS, core=`packages/core`. Codes as in section 3.1. T-cases and platform applicability are TEST_PLAN §6.

| T-ID | FR/NFR | Case | A | W | D | I | core | Note |
|---|---|---|---|---|---|---|---|---|
| T-AUTH-1 | 1.1 | Valid login → inbox | U | E+U | E+U | E+U | — |  |
| T-AUTH-2 | 1.1 | Bad credentials → inline error, fields kept | — | E+U | E+U | E+U | — |  |
| T-AUTH-3 | 1.1 | Network down at login → connection message + Retry works | — | E+U | U | U | — | Android and iOS: jest only. |
| T-AUTH-4 | 1.2 | JWT not readable from JS on web (cookie flags, no storage) | — | E+U | — | — | — |  |
| T-AUTH-5 | 1.3 | Token stored only in secure store on mobile | — | — | U | U | — | jest with a mocked secure store only; not verified on a device. |
| T-AUTH-6 | 1.4 | Identity-gate matrix: {contractor own, contractor other, owner same tenant, owner other tena... | U+OBS | — | — | — | — | Observed: Security pass / release re-run, 277 API tests passed (matrix 33 + policy 33 + schemathesis auth 4 among them). |
| T-AUTH-7 | 1.4 | Editing the URL or id in a web request cannot act as another contractor (proxy ignores a cli... | — | E+U | — | — | — |  |
| T-AUTH-8 | NFR-6 | Login rate-limit triggers after 5 attempts | U+OBS | — | — | — | — | Observed in the same release re-run (test_auth_http, test_login_service). |
| T-AUTH-9 | 1.4, 5.3 | Past candidate can't take or disturb a live offer (gate returns 409; no dispatch change, no ... | U | — | — | — | — |  |
| T-AUTH-10 | 1.1 | Login enumeration parity: unknown, wrong-password, disabled and null-hash accounts all retur... | U | — | — | — | — |  |
| T-AUTH-11 | NFR-6 | Rate limit can't be bypassed: email variants share a bucket, untrusted X-Forwarded-For ignor... | U | — | — | — | — |  |
| T-AUTH-12 | 1.4, NFR-6 | JWT rejection: alg none or confusion, missing or wrong claims, nbf/exp, stale token_version,... | U | — | — | — | — |  |
| T-AUTH-13 | 8.1, D11 | Logout revokes every token for the user, server-side *(after D11 approval)* | U | E+U | U | U | — | Web E is the session-expiry test (draft kept across re-login), not the logout-revocation check; revocation is API-level (U). |
| T-AUTH-14 | 1.4 | Structural gate coverage: route-table walk; every gated route has exactly one gate dependency | U | — | — | — | — |  |
| T-AUTH-15 | 1.4 (C-1) | No id oracles: byte-identical 403 and 404 bodies for other, cross-tenant, nonexistent and st... | U | — | — | — | — |  |
| T-AUTH-16 | 1.4 (C-3) | Owner/FM can't act as a contractor: mutating actions → 403, no state change | U | — | — | — | — |  |
| T-AUTH-17 | 1.2, 1.4 | Web proxy hardening: path traversal and encoded paths, header allow-list, Origin check on mu... | — | E+U | — | — | — |  |
| T-AUTH-18 | NFR-6 | Test clock absent outside local/test/ci; startup refuses misconfig; prod image lacks the tes... | U | — | — | — | — |  |
| T-IDEM-1 | 6.4, 7.4, D12 | Idempotency keys scoped per user + route + target; reuse with a different body → 422 IDEMPOT... | U | — | — | — | — |  |
| T-INBOX-1 | 2.2 | Offers sorted soonest deadline first; active sorted by most recently advanced | U | E+U | E+U | E+U | — |  |
| T-INBOX-2 | 2.3, NFR-4 | OfferCard anatomy; status color only on the risk line (DOM/style assertion) | — | E+U | E+U | E+U | — |  |
| T-SLA-1 | 2.4 | Formatter table: 12m / 4m (medium) / 45s (bold) / Expiring / Expired, no color | — | — | — | — | U |  |
| T-SLA-2 | 2.4 | Device clock off by ±5 min → countdown still matches server time | — | E+U | U | U | — | Android and iOS: jest only. |
| T-INBOX-3 | 2.5 | Auto-refresh at 20 s and on focus picks up a new offer | — | U | U | U | — |  |
| T-INBOX-4 | 2.5, 2.7 | Refresh failure keeps last list + error + Retry | — | E+U | U | U | — |  |
| T-INBOX-5 | 2.6, 5.3 | Stale-offer race: Ana's offer expires/reassigns while Marco's countdown shows time → Marco t... | U | U | U | U | — | NEVER-BREAK. No E2E on any client; API race and client handling are pytest / vitest / jest only. |
| T-INBOX-6 | 2.7 | Empty offers copy; empty active collapses | — | U | U | U | — |  |
| T-INBOX-7 | 2.7 | Skeleton shown during load (no spinner) | — | E | U | U | — |  |
| T-INBOX-8 | 2.7 | Offline banner, read-only cards | — | E+U | E+U | U | — | iOS is jest only (Maestro flow is android-only). |
| T-DISP-1 | 5.3 | Concurrent accept by two contractors → exactly one 200 (100-iteration property test) | U | — | — | — | — | NEVER-BREAK. API property test, suite-level evidence only. |
| T-DISP-2 | 5.1, 5.2 | Expiry by sweeper with no traffic, and lazily on read | U | — | — | — | — |  |
| T-DISP-3 | 4.3, 5.1 | Decline/expiry re-offers to next rank; last candidate → NO_CONTRACTORS | U | — | — | — | — |  |
| T-DISP-4 | 10.1 | Dispatch create is tenant-bounded (asset and candidates); contractor caller → 403 | U | — | — | — | — |  |
| T-WO-1 | 3.2 | Decision summary renders health (band color + number + label), risk, cause, action, evidence... | — | E+U | E+U | E+U | — |  |
| T-WO-2 | 3.3 | Packet sections all render for RTU-04 | — | E+U | U | U | — |  |
| T-WO-3 | 3.4 | No-packet fallback for AHU-NEW-01: exact copy, no empty boxes, no cause shown | U | U | E+U | E+U | — |  |
| T-WO-4 | 3.5 | Contractor response contains no `ranked_candidates` key | U | — | — | — | — |  |
| T-WO-5 | 3.7 | Sticky bar shows exactly one primary action per state; always visible while scrolling | — | E+U | U | U | — |  |
| T-WO-6 | 3.8 | Loading / error + Retry / offline-last-packet states | — | E+U | U | U | — |  |
| T-ACC-1 | 4.1 | Accept returns full packet; detail ready without a second fetch | U | E+U | E+U | E+U | — |  |
| T-DEC-1 | 4.2 | Decline with reason persisted; Skip declines in one tap; sheet dismissible | U | E+U | E+U | E+U | — |  |
| T-LIFE-1 | 6.1, 6.2 | En route → Arrived with confirm; events appended | U | E+U | E+U | E+U | — |  |
| T-LIFE-2 | 6.3 | Undo within 10 s appends CORRECTION; stage reverts; history intact | U | E+U | E+U | E+U | — |  |
| T-LIFE-3 | 6.4 | Out-of-order transition → 409; duplicate idempotency key → same event | U | — | — | — | — |  |
| T-LIFE-4 | 6.4 | Stage advanced on device 1 shows on device 2 after refresh | — | U | U | — | — | Two-device check has no E2E; unit only. |
| T-MEM-1 | 6.1 | App DB role cannot UPDATE/DELETE `memory_events` | U | — | — | — | — |  |
| T-MEM-2 | 6.1, 7.4 | Runtime DB role owns no tables; insert-only on events, completions and calibration; failure_... | U | — | — | — | — |  |
| T-LIFE-5 | 6.3 | Undo rules: same WO, latest uncorrected advance only, one correction per event, not after co... | U | — | — | — | — |  |
| T-COMP-1 | 7.1 | Required-field validation (failure code, matched toggle, labor bounds) | — | U | E+U | E+U | U |  |
| T-COMP-2 | 7.1, 7.4 | Predicted code offered first; override saves the contractor's code | — | U | E+U | E+U | — |  |
| T-COMP-3 | 7.2 | Draft survives: navigate away, reload (web), background + kill (mobile) | — | E+U | E+U | E+U | — | NEVER-BREAK. E on W, D, I. Web E includes the test that pins limitation #142. |
| T-COMP-4 | 7.3 | Submit failure keeps data: 500 and timeout → message + Retry → success | — | E+U | U | U | — | NEVER-BREAK. E on web only; Android and iOS are jest only (no Maestro flow). |
| T-COMP-5 | 7.3 | Offline queue: submit offline → banner → reconnect → auto-flush once → calibration recorded ... | — | E+U | E+U | U | — | NEVER-BREAK. E on web and Android; iOS is jest only (Maestro flow is android-only, no airplane mode on the simulator). |
| T-COMP-6 | 7.4 | Idempotent repeat submit; different key after completion → 409 | U | — | — | — | — |  |
| T-CAL-1 | 7.5 | Labels MATCH / PARTIAL / MISS / NO_PREDICTION (property test over the code catalog) | U | — | — | — | — |  |
| T-COMP-7 | 7.6 | Success copy then Inbox navigation; draft cleared | — | E+U | E+U | E+U | — |  |
| T-COMP-8 | 7.4, 7.5 | Concurrent completions with different keys → exactly one 200, one 409, one record each | U | — | — | — | — |  |
| T-COMP-9 | 7.1, 7.5 | Mass assignment and bounds rejected (extra=forbid); photo_ids must belong to this WO; label ... | U | — | — | — | — |  |
| T-PHOTO-1 | 7.7 | Upload valid image; reject > 10 MB and non-image; EXIF GPS stripped | U | e2e-skip+U | U | U | — | Web E2E skipped in all 6 projects (the test skips itself when no accepted job is left in the phase); unit evidence only. |
| T-PHOTO-2 | 7.7 | Photo queued offline then uploaded before the completion flush | — | — | U | U | — | Android and iOS: jest only, no Maestro flow. Web (not a listed platform) passes in all 6 projects via an in-memory fallback, see section 9. |
| T-PHOTO-3 | 7.7 (C-4) | Upload hardening: decompression bombs, polyglots stored re-encoded, all metadata stripped, p... | U | — | — | — | — |  |
| T-ACCT-1 | 8.1 | Account shows identity; sign out clears session and warns about unsent drafts | — | E+U | E+U | E+U | — |  |
| T-NAV-1 | 9.1 | Two nav items + disabled Voice stub; routes resolve | — | E+U | E+U | E+U | — |  |
| T-A11Y-1 | NFR-3 | axe: 0 serious/critical on every screen × state | — | E+U | — | — | — |  |
| T-A11Y-2 | NFR-3 | Screen reader announces countdown, pills, risk labels | — | E+U | U | U | — | Android and iOS: jest label audit only. |
| T-ERGO-1 | NFR-2 | All interactive elements ≥ 44×44 pt; body ≥ 16 px (automated measurement) | — | E+U | U | U | — | Android and iOS: jest measurement helper only. |
| T-THEME-1 | NFR-4, NFR-9 | Light + dark visual baseline for every screen; status solids only in `HealthScore`/`RiskBadg... | — | U | U | U | — | Lint and unit evidence only. The visual half (pixel compare) is not run by any CI workflow, see section 8. |
| T-PERF-1 | NFR-1 | k6: p95 < 300 ms at 50 rps | OBS-ci | — | — | — | — | Compose stack, 2 min at 50 rps (trend data). Staging 10-min run skipped, see section 7. |
| T-PERF-2 | NFR-1, NFR-3 | Lighthouse (mobile, throttled): perf ≥ 85, a11y ≥ 95 | — | OBS-pr | — | — | — | Lighthouse CI assertions passed on a PR run (not on main); scores not collected. |
| T-PERF-3 | NFR-1 | Mobile cold start (release build, Android emulator, median of 5) < 2.5 s | — | — | OBS | — | — | Observed: median 1605 ms of 5 on the CI emulator (budget 2500 ms). |


### FR → T-cases → result

"E" counts cells with a per-test passing E2E result; "suite-level only" counts cells with U and/or OBS evidence. Requirements with no T-case in TEST_PLAN §6 are listed as such: **FR-1.5, FR-2.1, FR-2.8, FR-3.1, FR-3.6, FR-10.2, NFR-5, NFR-7, NFR-8**. That contradicts the S1 exit rule "every requirement has a planned test". NFR-5 and NFR-8 are exercised in practice (T-COMP-3/4/5 and the browser matrix) but have no T-ID, and NFR-7 (observability) has no test at all. These are plan gaps for the product owner, not test failures.

| Requirement | T-cases | Applicable cells | E (per-test, nightly) | suite-level only (U/OBS) | skipped / gap |
|---|---|---|---|---|---|
| FR-1.1 | T-AUTH-1, T-AUTH-2, T-AUTH-3, T-AUTH-10 | 11 | 7 | 4 | 0 |
| FR-1.2 | T-AUTH-4, T-AUTH-17 | 2 | 2 | 0 | 0 |
| FR-1.3 | T-AUTH-5 | 2 | 0 | 2 | 0 |
| FR-1.4 | T-AUTH-6, T-AUTH-7, T-AUTH-9, T-AUTH-12, T-AUTH-14, T-AUTH-15, T-AUTH-16, T-AUTH-17 | 8 | 2 | 6 | 0 |
| FR-1.5 | none in TEST_PLAN §6 | - | - | - | - |
| FR-2.1 | none in TEST_PLAN §6 | - | - | - | - |
| FR-2.2 | T-INBOX-1 | 4 | 3 | 1 | 0 |
| FR-2.3 | T-INBOX-2 | 3 | 3 | 0 | 0 |
| FR-2.4 | T-SLA-1, T-SLA-2 | 4 | 1 | 3 | 0 |
| FR-2.5 | T-INBOX-3, T-INBOX-4 | 6 | 1 | 5 | 0 |
| FR-2.6 | T-INBOX-5 | 4 | 0 | 4 | 0 |
| FR-2.7 | T-INBOX-4, T-INBOX-6, T-INBOX-7, T-INBOX-8 | 12 | 4 | 8 | 0 |
| FR-2.8 | none in TEST_PLAN §6 | - | - | - | - |
| FR-3.1 | none in TEST_PLAN §6 | - | - | - | - |
| FR-3.2 | T-WO-1 | 3 | 3 | 0 | 0 |
| FR-3.3 | T-WO-2 | 3 | 1 | 2 | 0 |
| FR-3.4 | T-WO-3 | 4 | 2 | 2 | 0 |
| FR-3.5 | T-WO-4 | 1 | 0 | 1 | 0 |
| FR-3.6 | none in TEST_PLAN §6 | - | - | - | - |
| FR-3.7 | T-WO-5 | 3 | 1 | 2 | 0 |
| FR-3.8 | T-WO-6 | 3 | 1 | 2 | 0 |
| FR-4.1 | T-ACC-1 | 4 | 3 | 1 | 0 |
| FR-4.2 | T-DEC-1 | 4 | 3 | 1 | 0 |
| FR-4.3 | T-DISP-3 | 1 | 0 | 1 | 0 |
| FR-5.1 | T-DISP-2, T-DISP-3 | 2 | 0 | 2 | 0 |
| FR-5.2 | T-DISP-2 | 1 | 0 | 1 | 0 |
| FR-5.3 | T-AUTH-9, T-INBOX-5, T-DISP-1 | 6 | 0 | 6 | 0 |
| FR-6.1 | T-LIFE-1, T-MEM-1, T-MEM-2 | 6 | 3 | 3 | 0 |
| FR-6.2 | T-LIFE-1 | 4 | 3 | 1 | 0 |
| FR-6.3 | T-LIFE-2, T-LIFE-5 | 5 | 3 | 2 | 0 |
| FR-6.4 | T-IDEM-1, T-LIFE-3, T-LIFE-4 | 4 | 0 | 4 | 0 |
| FR-7.1 | T-COMP-1, T-COMP-2, T-COMP-9 | 8 | 4 | 4 | 0 |
| FR-7.2 | T-COMP-3 | 3 | 3 | 0 | 0 |
| FR-7.3 | T-COMP-4, T-COMP-5 | 6 | 3 | 3 | 0 |
| FR-7.4 | T-IDEM-1, T-MEM-2, T-COMP-2, T-COMP-6, T-COMP-8 | 7 | 2 | 5 | 0 |
| FR-7.5 | T-CAL-1, T-COMP-8, T-COMP-9 | 3 | 0 | 3 | 0 |
| FR-7.6 | T-COMP-7 | 3 | 3 | 0 | 0 |
| FR-7.7 | T-PHOTO-1, T-PHOTO-2, T-PHOTO-3 | 7 | 0 | 7 | 0 |
| FR-8.1 | T-AUTH-13, T-ACCT-1 | 7 | 4 | 3 | 0 |
| FR-9.1 | T-NAV-1 | 3 | 3 | 0 | 0 |
| FR-10.1 | T-DISP-4 | 1 | 0 | 1 | 0 |
| FR-10.2 | none in TEST_PLAN §6 | - | - | - | - |
| NFR-1 | T-PERF-1, T-PERF-2, T-PERF-3 | 3 | 0 | 3 | 0 |
| NFR-2 | T-ERGO-1 | 3 | 1 | 2 | 0 |
| NFR-3 | T-A11Y-1, T-A11Y-2, T-PERF-2 | 5 | 2 | 3 | 0 |
| NFR-4 | T-INBOX-2, T-THEME-1 | 6 | 3 | 3 | 0 |
| NFR-5 | none in TEST_PLAN §6 | - | - | - | - |
| NFR-6 | T-AUTH-8, T-AUTH-11, T-AUTH-12, T-AUTH-18 | 4 | 0 | 4 | 0 |
| NFR-7 | none in TEST_PLAN §6 | - | - | - | - |
| NFR-8 | none in TEST_PLAN §6 | - | - | - | - |
| NFR-9 | T-THEME-1 | 3 | 0 | 3 | 0 |


## 5 · Coverage (TEST_PLAN §4)

Source: CI run 50485064646 job logs (coverage artifacts `coverage-api` and `coverage-js` could not be downloaded; the printed summaries were read instead).

| Package | Lines | Branches | Threshold | Result |
|---|---|---|---|---|
| `apps/api` overall | 99.40% | 97.84% | 85 / 80 | ✅ |
| `app.identity_gate` | 100.00% | 100.00% | 95 / 90 | ✅ |
| `app.dispatch` | 98.69% | 95.24% | 95 / 90 | ✅ |
| `app.calibration` | 100.00% | 100.00% | 95 / 90 | ✅ |
| `packages/core` | 99.81% | 94.66% | 95 / 90 | ✅ |
| `apps/web` | 94.60% | 86.83% | 75 / n/a | ✅ |
| `apps/mobile` | 90.55% | 81.03% | 75 / n/a | ✅ |
| `packages/ui-web` (no §4 threshold) | 90.56% | 91.35% | n/a | informational |

API thresholds are checked by `scripts/check_coverage.py` in CI ("OK" per row). The JS values were compared with §4 by hand from the printed summaries. Other §4 items: 0 lint errors and 0 type errors (API and JS jobs green); 0 high/critical vulnerable dependencies; 0 secrets (gitleaks "no leaks found"); 0 axe serious/critical (T-A11Y-1).

## 6 · Open defects

| Severity | Open | Items |
|---|---|---|
| P0 | 0 | none |
| P1 | 0 | none |
| P2 | 1 | [#142](https://github.com/guangl2011/insmartfix/issues/142) Web: reloading the completion form while offline shows the browser offline page (no service worker). Data is not lost (draft and queue restore on reconnect, asserted by T-COMP-3 and T-COMP-5), so FR-7.2 holds; the gap is availability of the form while offline on a reload. Not labelled `bug` (no labels at all). Fix plan: either an app-shell service worker for the completion route or accept and document for v1 (mobile is the offline-first client). Needs a product-manager / web-engineer decision. |
| P3 | 0 | none |

Query used: `GET /repos/guangl2011/insmartfix/issues?state=open&labels=bug` returned `[]`. All 33 open issues were also listed.

Stale auto-opened issues: 32 open issues labelled `regression`, "Nightly regression on main (date)", #45 to #160 (one per red night, dated 2026-11-12 to 2026-12-18 with gaps). They are opened by the nightly workflow on every red night and never closed. The nightly of 2026-12-19 (dispatch) is fully green, and the failures behind the most recent issues were addressed by merged fixes (#152, #153, #155, #161, #164, #165). **I have not closed them**; they can be closed once the product owner agrees. Recent red Nightly runs for context: 49174746813, 49455994996, 49705643297, 49865384283, 50073937550, 50187304510, 50289109320, 50308603700 (2026-12-13 to 2026-12-18); the older failures (Nov to early Dec) were not re-examined.

## 7 · Security and performance detail

### Security (nightly run 50485083079, security.yml called from the nightly)

| Check | Result | Link |
|---|---|---|
| T-AUTH-6 matrix, policy, schemathesis auth fuzz; T-AUTH-14, T-AUTH-18 modules; T-AUTH-8 (`test_auth_http`, `test_login_service`) | 277 API tests passed (real Postgres, `REQUIRE_INTEGRATION=1`) | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261112) |
| Web T-AUTH-4 / T-AUTH-7 units (`src/server`, `src/auth`) | 83 passed | same job |
| ZAP baseline (web) and ZAP API scan, compose stack, ZAP 2.16.1 | 0 FAIL. Web: 9 WARN (Informational 6, Low 2, Medium 3), 58 PASS. API: 2 WARN, 113 PASS. 0 high. | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261168) |
| CSP / HSTS header check | 0 failures, 2 warnings: `script-src 'unsafe-inline'` on `/` and `/login` (known; nonce CSP is future work) | same job |
| Log PII scan | 0 findings, but only 26 log lines were scanned, so the sample is small | same job |
| pip-audit | No known vulnerabilities | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261243) |
| `pnpm audit --audit-level high` | Exit clean; 21 vulnerabilities reported: 19 moderate, 2 low, 0 high/critical | same job |
| gitleaks (full history) | "no leaks found" | [CI job](https://github.com/guangl2011/insmartfix/actions/runs/50485064646/job/155775201525) |
| Staging ZAP and headers | ⬜ skipped (green only because every step was skipped) | [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261106) |

### Performance

| Check | Result | Status |
|---|---|---|
| T-PERF-1 k6 on the CI compose stack, 50 rps for 2 min (not the 10 min of the plan) | reads p95 9.97 ms (threshold < 300), logins p95 110.36 ms (< 800), 0.00% errors, 6006 requests at 49.97 rps, all thresholds passed | OBS, trend data only. [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261109) |
| T-PERF-1 k6 on staging, 10 min | not run (D8) | ⬜ |
| T-PERF-2 Lighthouse CI, mobile throttled, `/login`, `/inbox`, `/jobs/[id]`, median of 3, budget perf >= 85, a11y >= 95, FCP < 1.5 s | Assertions passed in the LHCI step. Numeric scores are only in the step summary and the `lighthouse-reports` artifact, not collected. Ran on a PR head (`fd80be5`), not on `main`. | ⬜ numbers · assertion pass observed. [job](https://github.com/guangl2011/insmartfix/actions/runs/50483777160) |
| T-PERF-3 Android cold start, release APK, 5 runs | 1839, 1642, 1605, 1317, 1274 ms; median 1605 ms (budget 2500) on a hosted CI emulator, not a device | OBS. [job](https://github.com/guangl2011/insmartfix/actions/runs/50485083079/job/155775261123) |

## 8 · Screenshot gallery pointers

| Platform | State | Where |
|---|---|---|
| Web, Chromium, light and dark, mobile (Pixel 7) and desktop viewports | 11 screen states, 44 baseline PNGs, committed on `main` in `apps/web/e2e/visual/visual.spec.ts-snapshots/` (links below). Generated by the `visual-mobile` / `visual-desktop` projects, run against the mock data source. **Not run by any CI workflow**, so they are not a passing regression comparison. | links below |
| Web, WebKit / Firefox / Edge | none | not collected |
| Web PR screenshots | `origin/assets/web-screenshots` branch holds only `m4-t1/kit-light.png` and `kit-dark.png` (component kit, M4-T1). It is not a per-screen gallery. | branch |
| Android | Maestro `takeScreenshot` images (one per flow, 20 flows) are inside the `maestro-android` artifact of run 50485083079 | not downloadable here, not collected |
| iOS | Same, `maestro-ios` artifact (18 flows) | not downloadable here, not collected |

States with a web baseline: login (default, error), inbox (loaded, offline), detail (offer, active, decline dialog, gone), completion form, account (default, sign-out confirm). Not baselined: loading skeleton, empty inbox, inbox refresh error, completion error/queued/success.

| Screen state | Mobile light | Mobile dark | Desktop light | Desktop dark |
|---|---|---|---|---|
| login--default | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--default--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--default--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--default--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--default--dark-visual-desktop-linux.png) |
| login--error | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--error--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--error--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--error--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/login--error--dark-visual-desktop-linux.png) |
| inbox--loaded | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--loaded--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--loaded--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--loaded--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--loaded--dark-visual-desktop-linux.png) |
| inbox--offline | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--offline--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--offline--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--offline--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/inbox--offline--dark-visual-desktop-linux.png) |
| detail--offer | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--offer--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--offer--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--offer--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--offer--dark-visual-desktop-linux.png) |
| detail--active | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--active--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--active--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--active--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--active--dark-visual-desktop-linux.png) |
| detail--decline-dialog | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--decline-dialog--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--decline-dialog--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--decline-dialog--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--decline-dialog--dark-visual-desktop-linux.png) |
| detail--gone | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--gone--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--gone--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--gone--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/detail--gone--dark-visual-desktop-linux.png) |
| completion--form | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/completion--form--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/completion--form--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/completion--form--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/completion--form--dark-visual-desktop-linux.png) |
| account--default | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--default--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--default--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--default--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--default--dark-visual-desktop-linux.png) |
| account--signout-confirm | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--signout-confirm--light-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--signout-confirm--dark-visual-mobile-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--signout-confirm--light-visual-desktop-linux.png) | [png](../../apps/web/e2e/visual/visual.spec.ts-snapshots/account--signout-confirm--dark-visual-desktop-linux.png) |

## 9 · Known limitations and deferred items

1. **T-PHOTO-2 on WebKit passes through an in-memory fallback (PR #161, #164; #164 merged by the owner).** In the offline resilience test, WebKit cannot read the file that Playwright injects with `setInputFiles` while the network is down. The photo pipeline now copies the picked file into an in-memory blob, probes each decoder, and, when WebKit cannot re-encode or read it, falls back to the original picked JPEG or PNG; the queue transport then accepts JPEG or PNG (the server validates and re-encodes both). The test passes on `iphone14` and `webkit-desktop`, but it proves the fallback path with a Playwright-injected file, not the normal resize path and not a real iOS Safari photo pick while offline. On that path the client does not do the client-side resize to 2048 px (FR-7.7). **Worth a real-device check** (iPhone Safari: pick a photo from the library offline, then reconnect). TEST_PLAN §6 lists T-PHOTO-2 for Android and iOS only; the web run is an extra, and Android and iOS have jest evidence only.
2. **T-COMP-7 on iOS was fixed by a flow-only change (PR #165).** The Maestro tap on "Yes, matched" landed on the sticky Submit bar because the failure-code list pushed the radio group under it. The flow now scrolls the radio to the screen centre, taps it by id and asserts the checked state. The assertion is unchanged and the app was not changed. The PR attributes the failure to layout (the radios sit near the bottom edge under the sticky Submit bar on iOS); whether a real user can reach them comfortably on a small iPhone was not checked.
3. **Mobile E2E ran only in GitHub Actions**, never on a physical device and never by hand by QA. Both mobile jobs build with `EXPO_PUBLIC_DATA_SOURCE=mock`, so the Maestro flows exercise the app against the mock data source, not the live API. Both jobs still carry `continue-on-error: true` ("not gating until M5 lands"); that was not removed after M5, so a red mobile job does not currently turn the nightly red or open a regression issue (this run was green).
4. **Mobile coverage of the resilience cases is partial.** No Maestro flow carries the ID for T-AUTH-3, T-AUTH-5, T-AUTH-13, T-COMP-4, T-PHOTO-1, T-PHOTO-2, T-SLA-2, T-LIFE-4, T-INBOX-3/4/5/6/7, T-WO-2/5/6, T-A11Y-2, T-ERGO-1, T-THEME-1 (a flow may cover more than its name says; the log shows names only). T-COMP-5 and T-INBOX-8 are Android-only (airplane-mode toggling). iOS offline behaviour has jest evidence only.
5. **NFR-8 compatibility is only partly exercised.** Web: Chromium (Pixel 7, desktop), WebKit (iPhone 14, desktop), Firefox, Edge: all green; "last 2 versions" is whatever Playwright pinned. Mobile: Android API 34 only (spec: Android 10+), one iOS simulator (spec: iOS 16+).
6. **Web visual regression is not wired into CI** (section 8). The workflow header says "full web E2E + visual regression" but only functional projects run.
7. **Staging not provisioned (D8).** No staging deploy, ZAP, header check, k6 or rollback rehearsal has run. The Deploy staging workflow skips cleanly, which makes its check green; the same applies to the staging jobs inside the nightly.
8. **No service worker (#142).** Reloading the completion form offline on the web shows the browser's offline page. Draft and queue are safe.
9. **`script-src 'unsafe-inline'`** remains a warning (nonce CSP deferred; `STRICT_CSP=1` once available).
10. **Mobile cold start was measured on a CI emulator**, not a mid-range device; treat 1605 ms as an indicator, not a device measurement.
11. **Release-wide security-reviewer pass not recorded** (see 4c).
12. **Web `T-AUTH-13` E2E is a session-expiry test**, not a logout-revocation test; revocation is API-level only.
13. **Voice stub** (`wo_source` voice group) is out of scope for v1 and only covered by T-NAV-1.

## 10 · Method notes and tool findings

- Per-test E2E results are derived from job logs (section 3.1). The conversion and the static name scan used for the U code were run outside the repo and are not committed; the rules are stated in section 3.1 so they can be reproduced. A reviewer with artifact access can regenerate the strict matrix with `node tools/test-review-report/report.ts --fetch-run 50485083079 --fetch-run 50485064646 --repo guangl2011/insmartfix --defects issues.json --out report.md`.
- **Tool defect (not fixed here):** `tools/test-review-report/src/fetch.ts` uses `gh api ... --output <zip>`, which `gh` 2.89 rejects ("unknown flag: --output"). Redirecting stdout is the portable form.
- Staging and tag-gated checks cannot be proven from `main`; they need the D8 variables before they can be re-run.
- The nightly's green result is from a `workflow_dispatch` on `main`; no scheduled nightly on `785e156` had run when this report was written.

## Appendix A · Generator output, E2E results only

Generated by `tools/test-review-report` from the log-derived result files. "Not run" here means no per-test E2E result (API, core and unit cells are not in this table's inputs); read it together with section 4, not instead of it.

### A.1 Results by platform (E2E results only)

| Platform | Cases | Passed | Failed | Skipped | Not run | Executed |
|---|---|---|---|---|---|---|
| A | 36 | 0 | 0 | 0 | 36 | 0.0% |
| W | 40 | 30 | 0 | 1 | 9 | 77.5% |
| D | 38 | 18 | 0 | 0 | 20 | 47.4% |
| I | 36 | 16 | 0 | 0 | 20 | 44.4% |
| C | 2 | 0 | 0 | 0 | 2 | 0.0% |
| **All** | 152 | 64 | 0 | 1 | 87 | 42.8% |

Pass rate over cells that ran: 98.5%. Pass rate over all applicable cells: 42.1%.


### A.2 Failures, skips and gaps (generator view)

- T-PHOTO-1 on W: skipped
- T-PHOTO-2: 6 result(s) on a platform TEST_PLAN does not list (not counted)
- 87 applicable cell(s) have no per-test E2E result. Section 4 shows which of them have suite-level (U) or observed (OBS) evidence.


