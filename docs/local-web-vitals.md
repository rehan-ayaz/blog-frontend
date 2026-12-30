# Local Web Vitals and verification

The public Next.js site sends best-effort, same-origin `POST /api/vitals` reports for CLS, FCP, INP, LCP and TTFB. The payload contains only a metric name and rounded value. It sends no cookies, referrer, path, device identifiers or visitor IDs. The collector does not retain request bodies, routes or raw samples and provides no public metrics export.

The frontend process keeps bounded counters for the current UTC hour, accepts at most 1,200 samples a minute, and logs `[web-vitals]` aggregate counts and means on the first accepted-window request after rollover. Metrics with fewer than 10 samples are omitted. CLS is unitless; others are in milliseconds. Browser reports still go to the frontend origin; validated metrics are now forwarded to the shared backend collector. Existing infrastructure access-log privacy, retention and deployment settings are outside this collector.

## Shared performance monitoring (current implementation)
The same-origin Next route forwards only the validated metric to the configured Fastify API, without browser headers. The backend now records anonymous fixed histogram buckets in shared Redis with bounded sample budgets and seven-day TTL. The admin Automated Testing dashboard exposes last 24 hourly windows, sample counts, approximate p75 upper bounds and threshold classifications; unavailable and insufficient samples are shown honestly. The old process-local hourly mean logger and D-drive sink described below remain optional diagnostics. See [performance and scalability](performance-scalability.md) for the full audit, privacy, limits, automated test suite and production limitations.

## Repeat locally

After installing frontend and backend dependencies from the checkout, run the focused fixture, then the frontend suite using the already installed backend TypeScript test runner:

```sh
node backend/node_modules/tsx/dist/cli.mjs --test tests/web-vitals.test.ts
node backend/node_modules/tsx/dist/cli.mjs --test tests/*.test.ts
npm run typecheck
```

The checked-in CI workflow invokes the same frontend test suite; editing the local workflow does not trigger, publish or confirm a remote CI result.

## Optional D-drive storage and local check (Windows)

Create a dedicated writable directory on D: outside the project (not a junction to another drive). The following example uses `D:\CMS-monitoring`. Set the same environment variable for the frontend process and the check command; the setting is opt-in and needs the frontend to read it at startup. Nothing is added to the database or sent externally.

```powershell
New-Item -ItemType Directory -Path D:\CMS-monitoring
$env:CONTENTFLOW_VITALS_DIR = 'D:\CMS-monitoring'
# Start the existing local frontend by your normal procedure with this environment.
node --import ./backend/node_modules/tsx/dist/loader.mjs scripts/check-local-vitals.ts
```

The frontend writes only closed-hour aggregate samples (at least 10 measurements per metric) into the dedicated child folder `contentflow-vitals-v1`. It retains at most 168 hourly JSON slots and a bounded set of pending writes, reusing each slot after seven days; stale files can remain in the folder during idle periods, but are not treated as current data. No hourly file is written until a subsequent request closes the previous hour. A normal restart preserves files already written, not the in-flight hour. Use one frontend process per directory; aggregate merging across replicas is not implemented. Give only the frontend process and operator access to this folder.

The check reads the newest complete file within seven days and returns **0** when observed values did not cross the local screening thresholds, **1** if they crossed (hourly mean CLS >= 0.25, INP >= 500 ms, LCP >= 4,000 ms), and **2** if storage is off, unavailable, has no complete data, or the latest completed hour ended over two hours ago. These are local triage thresholds, not a Google CWV grade: field performance needs representative 75th-percentile data, and unauthenticated client observations are not authoritative. Use this command with an existing local scheduler if you want polling; no scheduled task or notifications are installed by the app.

For a filesystem regression check, set `CONTENTFLOW_VITALS_TEST_D_DIR` to a fresh empty fixture folder on D: with an existing parent (not the monitoring data folder), then run `node backend/node_modules/tsx/dist/cli.mjs --test tests/web-vitals-storage.test.ts`. The default CI runs non-filesystem checks without depending on a D: drive.