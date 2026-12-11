# test-review-report

Seeds `docs/testing/TEST_REVIEW_REPORT.md` (TEST_PLAN §9) from CI results. Never fabricates: a
test with no result on a platform is shown as **not run**.

    node tools/test-review-report/report.ts --results <dir> [--results <dir>...] \
      [--defects issues.json] [--fetch-run <run-id>...] [--out report.md] [--download-dir dir]

Platform attribution is by path of the result file: a path containing `android` is Android,
`ios` iOS, `playwright`/`web`/`vitest`/`e2e` web, `api`/`pytest` API (CI artifact names such as
`maestro-android`, `playwright-nightly-*`, `test-results-api` follow this). Anything else is listed
as unattributed and counts toward no cell. `--fetch-run` downloads a run's artifacts with
`gh api` into a fresh directory. `--defects` takes the JSON of
`gh api "repos/<repo>/issues?state=open&labels=bug&per_page=100" --paginate` (concatenated pages are accepted).
