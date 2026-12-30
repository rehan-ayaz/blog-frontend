# Google reporting dashboard: implementation and rollout

## Scope
Only the Search Console and GA4 page bodies change. Keep surrounding admin navigation, tabs and chrome unchanged. Use existing CMS brand tokens and a flat border treatment, with responsive KPI cards, a selectable time-series chart, breakdown and top pages. Motion is brief and disabled for reduced-motion preferences.

## Connection lifecycle
1. Before OAuth, keep website setup and the Google account connection flow. Adding a verification tag, Measurement ID or GTM container is not OAuth authorization to read reports.
2. After OAuth, select and save the authorized Search Console property, or the GA4 property and web stream. Hide setup once a valid saved selection exists.
3. The dashboard exposes one enable/disable toggle; the nearby management disclosure contains the explicit disconnect action. Turning off retains the connection and selection; reconnecting is required after a full disconnect. Existing independently saved website overrides remain independent of the OAuth flow.
4. Use dedicated loading, paused, no-data and error states. Never display mock data in the application.

## Reporting architecture
- Administrator-only GET endpoint, with bounded time windows and rate limits. Read the saved selection server-side. Reuse encrypted OAuth refresh credentials and the existing read-only scopes; never send tokens to the browser.
- Search Console: finalized web-search data, with independent total, daily, device and top-page queries. Use aggregate CTR and average position directly from Google, not the mean of daily values. Dates are Pacific Time; stop three days before today.
- GA4: separate aggregate, daily, channel and top-page reports, filtered to the chosen stream. Aggregate active users are not the sum of daily active users. Use complete days through yesterday in the property's reporting time zone.
- Separate invalid OAuth, API permissions, unavailable API, empty data and transient failures. Do not change public tracking settings when merely opening a report.

## Deployment and acceptance
- Enable Search Console API, Analytics Admin API (for discovery) and Analytics Data API (for reports) in the existing Google Cloud project. Ensure OAuth redirect and administrator access are correctly configured, then authorize each service and select its resource. No credential or token belongs in chat, screenshots or this document.
- Verify 7/28/90-day charts against the provider for the same web search type/property or GA4 stream and date range. Confirm missing rows are not presented as zeros, disabling does not revoke consent, disconnect reveals setup, and API errors never produce sample metrics.
- Check keyboard and screen reader access, desktop/mobile layout, dark theme, reduced motion and existing routes. Do not deploy or authorize accounts until requested.

## Official documentation
- https://developers.google.com/webmaster-tools/v1/searchanalytics/query
- https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport
- https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema
