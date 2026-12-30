# Automated Testing

Open `/admin/security?tab=automated-testing` as an administrator. The local API launcher enables the allowlisted runner. Reports stay in the ignored `.contentflow-verification/qa/runs` directory and include actual outcomes, bounded logs, timings and the source revision. Skipped fixtures are reported separately.

Run `node scripts/qa-runner.mjs --suite all-checks` for isolated checks. The runner strips application credentials, uses disposable PostgreSQL databases and Redis DB 15, and creates disposable source copies for builds. It never runs tests against the application's database. Concurrent runs are prohibited.

The optional GitHub Actions integration provides workflow history, job logs and verification dispatch. Configure `CONTENTFLOW_QA_GITHUB_REPO`, `CONTENTFLOW_QA_GITHUB_TOKEN`, `CONTENTFLOW_QA_GITHUB_REF` and, only when dispatch is wanted, `CONTENTFLOW_QA_GITHUB_DISPATCH=true`. Keep tokens on the backend. The workflow performs verification only; it contains no deployment or production promotion job.

Only administrators can view bounded GitHub logs. Local reports are retained on this computer; CI reports are retained as GitHub artifacts for 30 days. Missing provider credentials are shown as unavailable.
