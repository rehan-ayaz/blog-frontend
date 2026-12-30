# ContentFlow website performance, accessibility and quality audit
Date: 2026-12-27

## Scope and safety

Reviewed the existing public website, Next.js App Router, React shell and forms, Fastify categories/posts API, existing PostgreSQL and Redis caching, static images/font/CSS assets, security middleware, SEO and Admin Panel regression coverage. No design redesign, dependency installation, package-lock changes, database schema/migrations, credential/environment changes, external provider configuration changes, publishing, media migration/deletion or production deployment.

Verified checkpoint before edits: `D:\ContentFlow-LocalRuntime-20261221\performance-audit-checkpoint-20261227-140240`
- 660 existing source files copied and individually SHA-256 checked, including uncommitted work (393 existing dirty paths).
- Contains source, manifest, Git HEAD and pre-change status. Private dotenv files intentionally excluded from source backup.
- Prior complete verified database/media backup is still at `D:\ContentFlow-LocalRuntime-20261221\complete-safety-audit-checkpoint-20261227-133604\database-before-cleanup.dump`. No schema or database migration was required for this task.

## Implemented optimizations

### Website and client rendering
- Secondary editor-pick, sidebar and related article images now use native lazy-loading and async decoding; existing image URLs, dimensions and visual crop remain unchanged. Hero image priority retained and existing Next image/database-media compatibility retained.
- React server-render scoped caching for identical public post queries, category/tag lists, author pages, CMS page metadata/body and menus. Uses primitive cache keys; no new persistent caching or stale-content interval. Existing public API freshness/error behavior unchanged.
- Sticky header scroll handling updates the existing CSS class only when its threshold changes rather than rerendering the whole website shell.
- Decorative wave images now have empty alternative text and are hidden from the accessibility tree. Footer gallery links and search submit have accessible names.

### Backend and PostgreSQL/Redis
- Public categories aggregation now filters published posts in the LEFT JOIN and counts matching IDs, rather than joining drafts and filtering in the aggregate. Categories with zero published articles still appear with zero count. No schema/index migration.
- Existing versioned Redis cache uses the established bounded single-flight helper to coalesce simultaneous cache misses for the same category key; no TTL, invalidation behavior, security limits or key scheme changed.
- Local read-only original vs optimized SQL: identical results for all six categories; total posts 22, published 15. Estimated PostgreSQL planner total cost 26.39 -> 20.36 (22.85% reduction, NOT a measured latency percentage). Added disposable concurrent-category checks including zero-published-match category and draft exclusion; fixture passed. The local backend launcher was restarted once after all QA passed to activate the source, leaving frontend PID, PostgreSQL, Redis and backend environment bytes unchanged. Live API response again matched the old SQL's category counts.

### Accessibility and quality
- Added visible-on-keyboard-focus skip link, primary navigation naming and main landmark focus target.
- Search and navigation dialogs have labels, expanded/controls state, inert closed panels, focus management, focus containment, Escape and focus restoration. Mobile submenu toggles use actual buttons with keyboard support and expanded/controls relationships; desktop dropdowns also open on keyboard focus. Reduced-motion rules limited to matching UI transitions.
- Popular/Recent controls implement tab semantics, selected state, roving tab index and arrow/Home/End navigation.
- Comment input labels/autocomplete, status announcements and duplicate-submit guard. Form controls now link help/error text, required/invalid state, labels, grouped options and selected rating buttons; original native IDs, custom field validation and submission behavior retained. Signature drawing itself remains pointer-oriented and is not claimed keyboard-complete.
- A browser-confirmed React hydration warning originated exclusively from CSP nonce attribute hiding on the server-owned custom CSS style. Added scoped hydration-warning suppression on that exact style; nonce is still generated/applied and security policy is unchanged. Fresh browser reload produced zero new hydration warnings/errors.
- Scoped light-theme excerpt/newsletter privacy contrast improvement uses the same configurable text/heading palette, preserves dark-theme overrides and does not change the underlying database theme settings.

## Measured before/after

Same four local development-server URLs, representative single samples using sequential GET requests. HTML and resource metadata observed without fetching third-party assets. TTFB here is client-to-local response headers (not Lighthouse or production field CWV). Dev compilation, cache state and background activity vary; do not infer a global percentage speedup.

| Metric | Before | After |
| --- | ---: | ---: |
| Homepage eager/unspecified images | 22 | 14 |
| Homepage lazy images | 29 | 37 |
| Blog eager/unspecified images | 12 | 9 |
| Blog lazy images | 18 | 21 |
| Article eager/unspecified images | 17 | 11 |
| Article lazy images | 6 | 12 |
| Unnamed anchors/buttons, each sampled page | 5 | 0 |
| Homepage excerpt contrast ratio | 2.70:1 | 5.29:1 |
| Newsletter privacy text contrast | 2.70:1 | 5.29:1 |
| Local categories SQL planner cost | 26.39 | 20.36 |
| Homepage TTFB | 727 ms | 1,255 ms |
| Blog TTFB | 3,559 ms | 2,697 ms |
| Article TTFB | 4,123 ms | 660 ms |
| Contact TTFB | 2,622 ms | 3,319 ms |
| Homepage HTML bytes | 332,285 | 333,517 |
| Blog HTML bytes | 283,716 | 284,274 |
| Article HTML bytes | 371,822 | 372,295 |
| Contact HTML bytes | 104,107 | 102,515 |
| Local public raw stylesheet bytes | 307,737 | 309,292 |
| Script count (home/blog/article/contact) | 10/11/11/11 | 10/11/11/11 |
| Homepage backend requests observed | 10 | 10 |

The representative network timing is mixed; no reliable global TTFB improvement claimed. CSS increased by 1,555 raw bytes to support accessibility; existing script/style resources were intentionally preserved. Exact duplicate frontend/server reads are now deduplicated in React render scope, although no drop in homepage request count was observed in this single sample because it makes distinct legitimate requests. Category SQL plan is estimated cost rather than actual elapsed query time.

## Browser verification

- Local homepage loaded with one main landmark, skip link and named search/menu controls.
- Search dialog: focus moved to search input; Escape closed it and returned focus to Search.
- Navigation drawer: focus moved to Close menu and Escape returned focus to opener; closed dialogs verified inert/aria-hidden.
- Popular/Recent tabs: Right Arrow selected Recent, showed Recent panel and moved keyboard focus appropriately.
- Mobile viewport override configured to 390px: measured document client/scroll width 375/375 (scrollbar accounted for), no horizontal overflow, menu/search visible, drawer keyboard open/close passed. Desktop width 1905/1905, no horizontal overflow.
- Fresh browser homepage reload after narrow nonce fix: zero new console warnings/errors or hydration warnings; no completed broken images observed. Decorative wave icons no longer appeared in accessible tree. Dark theme and every third-party widget not independently audited in browser.

## Automated and live verification

Final isolated QA report ID `af092012-603c-45cb-af47-03f4aeef6340`. All 16 steps passed on first full run:
- Synthetic regression: 277 pass, 0 failed, 15 optional fixture skips.
- Secret files: 4 pass. Auth DB: 5 pass. Posts CRUD: 1, page revisions: 1, media/forms: 1, newsletter: 1, DB maintenance: 1, SEO/sitemap: 2, real Redis: 6, scalability (including new category correctness assertions): 1, Redis Web Vitals: 1.
- 301 passing test executions in final suite, zero assertion failures; 15 skipped synthetic opt-in cases not counted as passes. Explicit isolated checks exercise the necessary database/cache cases independently. Earlier targeted runs: 16/17 pass (1 opt-in Redis skip), 12/12 security/footer/reCAPTCHA, 5/5 accessibility/form, frontend/backend standalone TypeScript passed.
- ESLint, frontend TypeScript, Fastify backend production build, Next.js production build: PASS.
- Representative homepage/blog/article/contact HTTP 200 before and after. Backend health HTTP 200, PostgreSQL and Redis true, categories HTTP 200 after activation, live category counts match previous SQL. Final row counts: 22 posts, 4 pages, 6 categories, 21 tags, 31 media, 4 media binary records, 2 private upload records, 3 users, 21 settings. No record deletion or schema modification. Normal public GETs/browser activity may generate existing view/vitals/analytics telemetry normally; no CMS content/settings writes were performed.
- Git secret guard passed. Existing root build/dependency/credential/config paths unchanged. No abandoned QA workspaces or lock after suite.

## Preserved / not run

- Existing fonts already use swap; no lossless WOFF2 converter installed locally. No unsupported font conversion, subset, weight removal or unproven preload change.
- Existing CSS/icon libraries, dynamic Code Manager snippets, third-party integrations, responsive styling and script bundles retained. Removing them without a production dependency/visual audit could break configured content. No bundle size reduction or Lighthouse score claim.
- No global cache TTL/rate-limit change or new database index/migration. Existing Redis cache invalidation, authentication, permissions, upload validation, CSP and dynamic Admin settings retained.
- No real external Cloudinary/SMTP/OAuth provider login or sending/uploading, no production push/deploy, no field LCP/CLS/INP measurement, no exhaustive assistive technology or dark/custom-theme contrast audit. Only controlled QA, local browser, HTML and database checks are claimed.

## Rollback

Restore only the files changed by this task from the verified checkpoint's `source/` tree after comparing against any newer user edits. Do not reset Git or overwrite unrelated work. Changed existing paths: `lib/api.ts`, `backend/src/routes/categories.ts`, `backend/tests/scalability.test.ts`, `app/(public)/layout.tsx`, `app/(public)/page.tsx`, `app/(public)/blog/[slug]/page.tsx`, `app/(public)/contact/page.tsx`, `components/public/PublicSidebar.tsx`, `components/public/PublicShell.tsx`, `components/public/InteractiveControls.tsx`, `components/public/FormRenderer.tsx`, and `public/css/style.css`. New test: `tests/public-performance-accessibility.test.ts`. This report is documentation only. Backend source rollback requires the same local API launcher restart, without altering database data. No database restore needed.
