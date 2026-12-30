# ContentFlow project organization and environment audit

Date: 2026-12-27

## Result

The existing source layout is already compatible with Next.js at repository root and a separate Fastify/TypeScript backend. No application source, page, layout, component, CSS, route, schema, migration, package or deployment configuration was moved or changed during this audit. A new frontend folder would require changing build roots, relative imports, routing and CI; that is unnecessary risk for a completed working site.

See [README](../README.md) for the final folder tree and [environment configuration](environment-configuration.md) for detailed ownership of configuration.

## Safe checkpoint

Before changes, the Git working tree had 388 existing modified/deleted/new paths. A checked local source checkpoint was created at:

`D:\ContentFlow-LocalRuntime-20261221\project-organization-checkpoint-20261227-125627`

657 existing source files (12.9 MiB) were copied and individually SHA-256 verified, including uncommitted and non-ignored new files. Also saved were Git HEAD, pre-change status and source manifest. Existing private environment files were intentionally not copied into the source checkpoint. The actual database and private credentials were not changed.

## Changes

- Renamed the frontend root `.env` to `.env.local` (same file contents, same Windows ACL, equivalent effective Next.js development and production settings; rollback guard verified). No key values were added, removed or regenerated. Backend dotenv files were not changed.
- Updated root and backend `.env.example` placeholders. Documented optional Web Vitals settings, backend pool size, legacy media root, Gmail/Outlook OAuth application registration and callback origin. Existing database/Redis/Google/session/worker/scanner/QA variables remain documented.
- Added root `README.md` and `docs/environment-configuration.md`. Updated local startup documentation for `.env.local`.
- Improved `scripts/check-secret-files.mjs` to inspect untracked, non-ignored candidates and disallow public-prefixed database/cache connection or certificate variables. Extended the matching regression tests.
- Verified existing Git ignore and hook configuration. All actual dotenv files (including alternate backend configs) remain ignored; only safe example templates are tracked or eligible for versioning. An exact-match audit of current environment secret values against repository source found no matches, and local Git history contained no private dotenv/key/dump paths detected by the path check. These limited checks do not guarantee the absence of every possible credential leak.

## Data and configuration

Existing PostgreSQL/Redis connections, encryption and session secrets preserved. Cloudinary remains in encrypted `cf_cloudinary_settings`; email provider profiles and tokens remain encrypted in database; SEO, analytics, Google website settings, reCAPTCHA website config, branding and other site content controls remain database-backed. No dynamic setting has been converted to a static variable. The only frontend public env names currently present are site origin and browser API origin. Secret-bearing variables are backend/server-only.

No production deploy or Git push. No migration of existing media, deletion, seed, reset, or write to the active application database was performed. DB integration suites used controlled disposable databases and isolated cache fixtures.

## Verification

All 16 steps of isolated QA suite `all-checks` passed:

| Check | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Synthetic regression | 274 | 0 | 15 |
| Secret file tests | 4 | 0 | 0 |
| Disposable PostgreSQL authentication | 5 | 0 | 0 |
| Posts CRUD | 1 | 0 | 0 |
| Page revisions | 1 | 0 | 0 |
| Media/forms | 1 | 0 | 0 |
| Newsletter delivery/consent | 1 | 0 | 0 |
| Database maintenance | 1 | 0 | 0 |
| SEO and sitemap | 2 | 0 | 0 |
| Real Redis cache and limits | 6 | 0 | 0 |
| Isolated HTTP load/PostgreSQL | 1 | 0 | 0 |
| Redis Web Vitals | 1 | 0 | 0 |
| ESLint | Pass | — | — |
| Frontend TypeScript | Pass | — | — |
| Backend production build | Pass | — | — |
| Frontend production build | Pass | — | — |

298 test executions passed, zero failures. 15 opt-in fixture cases were skipped in the synthetic run; separate explicitly isolated fixture suites executed relevant database/cache tests. An additional Cloudinary schema/upload/migration lifecycle PostgreSQL fixture passed (1/1). 299 total passing test executions across both runs. The secret guard also passed a temporary Git fixture that checked ignored dotenv files, recognized dummy untracked credentials, disallowed public DB URLs, and verified the credential text was not printed.

Local smoke: homepage, admin login, blog, media/Cloudinary, Code Manager, robots.txt, sitemap.xml, direct and proxied API health all returned HTTP 200. Anonymous authentication endpoint returned HTTP 401 as expected. Backend health reported PostgreSQL and Redis healthy.

QA report ID: `ef03b6e2-d23d-4502-bca5-03d053b8f145` (local ignored QA report directory).

## Remaining manual checks

No production settings or deployment changes are needed for these local organizational changes. Live Cloudinary account verification still requires a valid actual API secret; previous credential rejection is unresolved. Real external SMTP/OAuth/Cloudinary service calls were not made with user credentials as part of this audit. Passing controlled tests verify the implementation, not external account validity. Existing sources and local running services remained available. No absolute guarantee of security or production functionality is claimed without live authorized service and deployment verification.
