# ContentFlow CMS — Security Audit and Hardening Report
Date: 24 December 2026
Scope: existing local Next.js/Fastify CMS, its public and admin form inputs, rich text, custom code, upload paths, REST API, authentication/authorization, PostgreSQL and Redis. Local implementation only; no live attack tests or production deployment.

## Executive outcome
The security hardening is implemented on the local project. The controls now vet saved form definitions and submissions on the server, protect session-cookie mutations, constrain active custom code permissions, and fail closed when an upload cannot be verified. Local database and source backups were completed before applicable changes. The local PostgreSQL schema was updated only with the additive 028 migration. Production release remains gated on the infrastructure checklist below.

## Audit findings and closure
| Priority | Finding | Local outcome |
| --- | --- | --- |
| Critical | Old form attachments could be placed in a static public directory, and client-provided attachment references could be accepted without a one-time, server-verified upload. | Private staged storage; per-field validation, scanned bytes, short-lived signed proof bound to form/field/owner, atomic one-use claim, authenticated download; legacy public path blocked. |
| High | Media intake trusted declared MIME/size and device-supplied dimensions, without mandatory content inspection and malware scanning. | Canonical file extension/MIME/signature checks; bounded decode/re-encode for raster images, metadata removal, raw and processed malware inspection, scanner outage fail-closed, no pre-inspection public Blob ticket. |
| High | Existing SVG media and unsupported active file types could enter the upload surface, including historical media not marked verified. | New SVG/legacy executable or macro formats rejected; old static SVG has a narrowly allowlisted XML tree, no script, foreign markup or external references; historical database bytes served only after verification. Existing three local database media records verified with Windows Defender and safe representations stored; zero unverified remain locally. |
| High | Generic public forms relied partly on frontend field validation and untrusted hidden/readonly values. | Strict bounded saved schema and semantic server-side values; choices, numeric range, date/time, email/URL, length, safe regex, attachment policy and required rules; hidden/readonly from persisted defaults; disabled and untrusted fields excluded; generic password collection disallowed. |
| High | Active Code Manager edits/restores could alter published code without activation permission. | Administrative settings permission reinforced; active edits/restore use explicit toggle permission and atomic status guard. Authorized custom code remains deliberately powerful. |
| Medium | Session-cookie mutations needed a consistent CSRF/origin defense. | Trusted origin/referrer and Fetch Metadata checks, non-simple same-origin request marker, explicit API-key and signed webhook/worker separation; restrictive CORS retained. |
| Medium | Abuse limits needed defense across requests, upload sessions and scaled instances. | 1 MiB standard body limit, route-specific upload chunk limits, URL length limit, file-size/processing/concurrent reservations, per-owner and global storage/count budgets for private forms; existing auth limits and shared Redis required for sensitive public writes in production. |
| Medium | Field and content lengths / rich text / spreadsheet exports needed stronger boundaries. | Bounded page/post and form fields; maintained sanitize-html for rich-text, plain form data and HTML preview; safe redirect, export formula guarding and generic error responses. |
| Low | Some existing tests assumed deprecated UI features or trusted raw uploaded bytes. | Updated actual expectations to match intended UI and normalized/scanned data; security and integration regressions added. |

## Architecture and controls inspected
- Fastify route inventory across all registered route modules, including public form submit/upload, admin media and legacy upload, external CMS API, auth, posts, pages, menus, settings, comments, newsletters, contact, categories/tags, SEO, email/webhook and Google/reCAPTCHA integration routes; Next API routes and frontend rendering/validation surfaces.
- Existing parameterized PostgreSQL query bindings and allowlisted dynamic query columns were reviewed; no SQL injection was confirmed in the reviewed paths. Synthetic malformed ID/SQL-like input is tested separately from any live data.
- Existing authentication, role checks, writer ownership scopes, API-key permissions, token rotation, CSP and security headers were retained; scoped form access, active code permission and upload ownership rules were strengthened.
- Maintained Zod schema validation and sanitize-html are used. Raster verification relies on Sharp already in the project ecosystem, now declared directly for the backend.
- Typed file allowlist, canonical filename/format, 10 MiB maximum accepted file, chunks up to 1 MiB, 8192 maximum raster dimension, 20 million aggregate pixel budget, two simultaneous inspections per process; bounded image and scanner processing. Documents are served as downloads rather than executable inline content. DOCX directory/size/path/macro checks avoid extraction. Audio/video receive canonical type, container-signature and malware inspection; a full codec decoder/transcoder is not claimed.
- Windows Defender is the local scanner; the implementation supports trusted HTTPS scanning or loopback ClamAV on appropriate hosts. Clean is the only successful verdict. Scanner error, rejection, timeout or unavailability never makes new content public. The scanner is not silently replaced by a permissive fallback.

## Database and recoverability
- Full source backup: 608 files with SHA-256 manifest, stored locally in the security audit backup directory. Source worktree already included unrelated user changes before this task; those were preserved. The database and source backup directory is D:/ContentFlow-LocalRuntime-20261221/security-audit-backup-20261224-105216; its artifacts are private and should not be published.
- Verified PostgreSQL custom-format local backup before migration (pg_restore catalog check). Migration 028 is additive: media ownership and verification metadata, indexes, and private form attachments. No tables of existing user content were dropped and no database reset was performed.
- The migration was first exercised in randomly named disposable PostgreSQL databases before application to the exact loopback project database. An additional verified scan normalized three historical local database media files without deleting them or changing their media IDs/URLs. Existing form settings were checked read-only; no invalid saved field, step or form configurations or legacy password fields were found. No historic form attachments were present in the local database.
- Historical static/external URL references are not files hosted by the CMS database and are not represented as malware-scanned bytes. Existing externally linked resources remain subject to safe URL validation; their remote contents are outside local scanner coverage.

## Verification
- Backend TypeScript build and frontend TypeScript check: PASS.
- Focused security tests: 22/22 pass initially; expanded with static legacy SVG allowlist tests, malformed upload, unavailable scanner, form authorization, forged/replayed attachment proof, private download, XSS, SQL-like input and CSRF integration checks.
- Disposable database regressions: 5/5 pass; CMS upload/branding/settings/headers/footer/categories/page/post/rich editor/author persistence; private upload workflow and access; database optimizer; page revisions; SEO/sitemap. Extended media fixture: PASS.
- Real disposable authentication fixture: 5/5; real refresh rotation and login hash migration, replay/expiry, authorization.
- CMS external API management fixture: 1/1 pass with a synthetic scanner injection; separately verifies media permission, content and lifecycle.
- Google OAuth/reCAPTCHA/database recovery fixture: 3/3 pass (mock provider plus disposable local DB).
- Redis cache and rate-limit fixture: 6/6 pass, including shared limiter and isolated network disconnect/recovery.
- Filesystem vitals fixture: 3/3 pass in a separate fixture folder.
- Real local Defender: successful raw and sanitized scans of the three historical records; zero unverified DB files remain.
- Full final synthetic suite: 215 total, 205 passed, 0 failed, 10 opt-in skips. All opt-in fixture groups passed in separate isolated runs as listed above; three secret-file tests passed and the working-tree secret-file guard passed.
- Final local services restarted and verified: frontend HTTP 200; backend status OK, PostgreSQL connected, Redis connected; all three historical verified database media records served HTTP 200 with expected MIME and nosniff; old public form attachment path returned HTTP 404. No live production changes.

## Required before any production deployment
1. Take a verified Neon backup/branch and test migration 028 there. Do not apply it against live production until an agreed release window and validation. No Neon changes were made in this task.
2. Provision a private, trusted malware scanner with a HTTPS endpoint that accepts raw bytes and returns an authenticated clean/infected verdict with matching SHA-256. Configure CONTENTFLOW_UPLOAD_SCAN_URL and CONTENTFLOW_UPLOAD_SCAN_TOKEN only after the service and data-handling boundary are approved. Alternatively use a local ClamAV daemon for a self-managed server. Do not publish files during scanner outage.
3. Prove shared Redis is reachable in the configured backend environment. Earlier production health had Redis unavailable; secure public writes must fail closed rather than quietly fall back per instance.
4. Check every historical production database media record, normalize approved raster/static SVG assets, mark verification only after a successful scan, and audit any publicly accessible old Blob/direct/static objects before switching traffic. New upload flow must never return a public URL for unverified bytes. Missing verified assets are intentionally unavailable until checked; staged rollout prevents unexpected broken branding.
5. Verify hosted platform resource limits, filesystem and timeouts, actual provider reCAPTCHA, admin login, publishing and forms with synthetic data in a staging environment. Confirm real scanner reachability and a clean/rejected/unavailable test at staging before production.
6. Historical public URLs outside the CMS database, SaaS/provider permissions, actual malware detection quality, broad load testing, dependency vulnerability advisories and independent penetration testing require separate ongoing review. Defense-in-depth reduces risk; there is no 100% attack-prevention guarantee.

## References
- OWASP Input Validation Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
- OWASP File Upload Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html
- OWASP Cross Site Scripting Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
- OWASP SQL Injection Prevention: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
- OWASP CSRF Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
- OWASP API Security Top 10: https://owasp.org/API-Security/
- Microsoft Defender command-line documentation: https://learn.microsoft.com/en-us/defender-endpoint/command-line-arguments-microsoft-defender-antivirus
- ClamAV scanning documentation: https://docs.clamav.net/manual/Usage/Scanning.html
