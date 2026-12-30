# Google integrations

Open **Admin → Administration → Google Integrations**. The existing five sections have independent save and enable controls. Website Settings can be saved without OAuth. A saved website configuration controls public output for that service, including when disabled. **Use Saved OAuth Configuration** returns publishing to the retained OAuth settings.

## Website setup

| Service | Configuration |
| --- | --- |
| Search Console | Use the root URL of this deployment. Paste Google’s token or the complete verification meta tag. For DNS, add the displayed TXT record at your DNS provider. **Check Verification Record** confirms that this deployment publishes the matching tag or that DNS returns the expected TXT record. Finish ownership verification in Google Search Console. |
| Google Analytics 4 | Enter the web stream Measurement ID. Choose direct GA4 or supply a GTM container ID. In GTM mode, configure the Google tag and map the `contentflow_page_view`, `contentflow_click`, `contentflow_file_download`, `contentflow_login`, and `contentflow_sign_up` data-layer events as needed. Disable duplicate automatic or history-based page views and review Enhanced Measurement before turning on equivalent CMS events. Both consent options wait for explicit Analytics consent. Login and signup event names are sent on the next consenting public-page visit in the same browser tab. |
| AdSense | Enter the publisher ID and add placements with Google’s separate numeric slot IDs. Auto Ads also need to be enabled in the AdSense account. For `/ads.txt`, paste any seller entries to keep into **Existing ads.txt Entries**, then enable management to append the publisher’s direct entry. The route keeps these entries when the managed publisher entry is disabled. Keep a single `/ads.txt` source at deployment. If moving from a proxy-managed or static file, copy its entries before changing the routing. Google determines site approval and eligibility. |
| Ad Manager | Enter the network code and enable GPT. Use an ad unit path from the selected network and unique container IDs. Choose sizes, page targeting and placement locations. Development test configuration uses a Google sample display unit and suppresses Ad Manager serving in production. Test settings and the Publisher Console cannot verify production inventory. |
| reCAPTCHA | Choose Enterprise score-based, classic v2 Checkbox, v2 Invisible, or v3. For classic keys, save the Site Key and matching Secret Key. A blank secret preserves the stored value. Only score-based versions have a minimum score. Select the forms and a rejection message. The local-development setting restricts protection to a nonproduction localhost deployment and still requires Google verification. Password reset is operator-managed in this CMS and has no public submission form. |

Manual units are available before, within, and after articles, plus in the sidebar or footer. In-article placement counts top-level paragraphs. Ads require Advertising consent and a supported public route. Google may require a certified consent management platform. [Google publisher consent requirements](https://support.google.com/adsense/answer/13554116)

## Optional OAuth

Use the connection card to choose a Google account with access to the service. **Load Google Resources** lists the account’s properties, streams, sites, or networks. **Verify & Sync** rechecks API access to the saved resource. OAuth status pertains to the connected resource. The console and website settings do not display Google reporting or earnings data.

## Environment and Google Cloud setup

Use `backend/.env.example` for local setup. The backend loads `backend/.env` and gives deployment environment variables precedence. Use separate Google Cloud projects, OAuth clients, redirect URLs, and secret-manager values for development and production.

| Backend variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth web application client ID |
| `GOOGLE_CLIENT_SECRET` | OAuth web application client secret |
| `GOOGLE_REDIRECT_URI` | Exact callback URI ending in `/api/admin/google/oauth/callback` |
| `GOOGLE_SEARCH_CONSOLE_API_ENABLED` | Search Console API availability |
| `GA4_API_ENABLED` | Google Analytics Admin API availability |
| `GOOGLE_ADSENSE_API_ENABLED` | AdSense Management API availability |
| `GOOGLE_AD_MANAGER_API_ENABLED` | Ad Manager REST API availability |
| `ENCRYPTION_KEY` | Existing backend settings encryption key |
| `TOKEN_ENCRYPTION_KEY` | Independent 32-byte random Google token key, represented by 64 hexadecimal characters |
| `SESSION_SECRET` | Independent OAuth state and PKCE key, at least 32 characters |
| `GOOGLE_RECAPTCHA_API_ENABLED` | Availability of the reCAPTCHA API |
| `GOOGLE_RECAPTCHA_PROJECT_ID` | Google Cloud project that owns the reCAPTCHA website key |
| `GOOGLE_RECAPTCHA_API_KEY` | Restricted backend API key used to create reCAPTCHA assessments |

Generate new keys locally with `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"` and write each result to the corresponding deployment secret. Preserve the existing `ENCRYPTION_KEY` for data already encrypted with it. The backend validates its regular database and application secrets as well, including `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECRET`, and `REVALIDATE_SECRET`. Set the internal server URLs and allowed browser origins using `API_INTERNAL_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_URL`, and `CORS_ORIGINS` as shown in the examples. A fresh development database seed uses separately supplied `SEED_ADMIN_PASSWORD` and `SEED_EDITOR_PASSWORD` to create missing accounts.

1. Configure the Google OAuth consent screen and web client. Add test users while the consent screen is in testing. Complete publishing and app verification where Google requires it. Register the exact callback in Google Cloud. For local development, the default callback is `http://localhost:4000/api/admin/google/oauth/callback`. Use HTTPS in production and route the callback to Fastify. Serve the CMS and its authenticated API under the same host in deployments that use the existing host-only session cookies. [Google OAuth web server guide](https://developers.google.com/identity/protocols/oauth2/web-server)
2. Enable the Google APIs you will use in that project. Enable the corresponding backend flags and restart Fastify. The flags govern OAuth and Enterprise API availability. The four standalone website configurations can publish without OAuth API flags.
3. Keep the OAuth callback query, login cookies, authorization headers, and backend secret values out of reverse-proxy and telemetry logs. Use the request path without its query for callback access logs. Keep the real `.env` files in local or deployment secret storage.

| Integration | OAuth resource scope | Website behavior |
| --- | --- | --- |
| Search Console | `webmasters.readonly` | Publishes the optional HTML verification token for the selected website. Use DNS for domain property verification. |
| GA4 | `analytics.readonly` | Loads the selected web stream's Google tag after visitor consent. The page-view switch controls ContentFlow's navigation events. Turn off history-based page views in the stream when using that switch to avoid double counting, and review the stream's enhanced measurement settings. |
| AdSense | `adsense.readonly` | Loads the approved site's publisher tag after visitor consent. Auto Ads must match the setting in AdSense. Enter the Ad Slot ID from the selected publisher account for manual placements. Manage Auto Ads page exclusions in AdSense. |
| Ad Manager | `admanager.readonly` | Loads Google Publisher Tag after visitor consent. Choose an active display ad unit and a supported size for each website position. Confirm the network has eligible line items and creatives for those units. |

The full API scope strings start with `https://www.googleapis.com/auth/`. Connections also request `openid email` for verified Google account identity. Google can limit offline access and refresh-token lifetime while an app uses the testing consent screen. See the provider references for [Search Console](https://developers.google.com/webmaster-tools/v1/sites/list), [GA4 streams](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.dataStreams/list), [AdSense sites](https://developers.google.com/adsense/management/reference/rest/v2/accounts.sites), and [Ad Manager authentication](https://developers.google.com/ad-manager/api/authentication).

OAuth-discovered fixed-size units can use the sidebar, article end, and footer. For older OAuth-only settings, Ad Manager takes precedence at a shared position. Standalone placements keep each provider’s slots independent.

## reCAPTCHA

1. Enable the reCAPTCHA Enterprise API in the deployment's Google Cloud project and create a **score-based website key**. Allow the exact deployment hostname in the key settings and use a separate key for localhost testing. [Google Cloud website keys](https://docs.cloud.google.com/recaptcha/docs/create-key-website)
2. Set `GOOGLE_RECAPTCHA_PROJECT_ID` and `GOOGLE_RECAPTCHA_API_KEY` in the backend secret store, restrict the API key to the reCAPTCHA Enterprise API, and set `GOOGLE_RECAPTCHA_API_ENABLED=true`. Restart Fastify. [Google Cloud API key restrictions](https://docs.cloud.google.com/docs/authentication/api-keys-best-practices)
3. In **Google Integrations → reCAPTCHA**, save the public site key, minimum score, and forms to protect. Contact, article comments, newsletter signup, admin login, and admin signup are available. Start with the default score of `0.5` and review actual assessment outcomes for the deployment.

Protected forms request a fresh reCAPTCHA token on submit. Fastify checks Google token validity, the expected hostname and form action, and the score before writing a submission to PostgreSQL. Enabled forms reject submissions while verification is unavailable. The assessment API key stays in the request header from Fastify to Google. [Google Cloud assessment verification](https://docs.cloud.google.com/recaptcha/docs/create-assessment-website)

Classic submissions use Google’s server-side `siteverify`. Fastify validates hostname and challenge time, and checks action and score for v3. Verify the keys in a staging deployment before selecting Admin Login. A deployment operator can recover from a production CAPTCHA lockout by restoring known-good integration settings or disabling the reCAPTCHA setting through the trusted database administration channel. Existing password checks and rate limits continue to apply. [Classic reCAPTCHA verification](https://developers.google.com/recaptcha/docs/verify)

## Endpoints and storage

The admin routes below require a current active administrator session. The OAuth callback also requires a matching, unexpired state bound to the initiating administrator. The public site endpoint returns only the Google IDs and options needed to publish the tags.

| Method | Endpoint |
| --- | --- |
| GET | `/api/admin/google/integrations` |
| POST | `/api/admin/google/:service/connect` |
| GET | `/api/admin/google/oauth/authorize` |
| GET | `/api/admin/google/oauth/callback` |
| POST | `/api/admin/google/:service/resources` |
| PUT | `/api/admin/google/:service/settings` |
| DELETE | `/api/admin/google/:service/website-settings` |
| POST | `/api/admin/google/search_console/check-website` |
| POST | `/api/admin/google/:service/sync` |
| POST | `/api/admin/google/:service/disable` |
| POST | `/api/admin/google/:service/disconnect` |
| GET | `/api/google/site-config` |
| GET | `/ads.txt` via `/api/google/ads.txt` |
| GET, PUT | `/api/admin/google/recaptcha` |
| GET | `/api/google/recaptcha/site-config` |

`:service` is `search_console`, `ga4`, `adsense`, or `ad_manager`. Redirects back to the admin page carry a status and service only.

| PostgreSQL table | Stored data |
| --- | --- |
| `google_integrations` | Service enablement, connection revision, latest sync and verification, and standalone website settings and check results |
| `google_oauth_connections` | Account identity, granted scopes, token expiry and refresh timestamps, status, encrypted refresh token |
| `google_oauth_attempts` | Keyed state digest, initiating administrator, service, revision and expiration |
| `google_search_console_properties` | Property URL, type, permission and verification status |
| `google_analytics_properties` | Analytics account, property, data stream and Measurement ID |
| `google_adsense_accounts` | Publisher, account, website approval and remote Auto Ads status |
| `google_ad_manager_accounts` | Network code and name |
| `google_ad_placements` | Position, unit ID, verified Ad Manager path and dimensions |
| `google_integration_settings` | Saved per-service selections and configuration |
| `google_sync_history` | Discovery, configuration and verification outcomes |
| `google_integration_logs` | Redacted activity outcomes and the acting administrator |
| `google_recaptcha_settings` | Version, public site key, protected forms, minimum score, failure action, enablement, last editor and encrypted classic secret |

Apply schema changes with `npm --prefix backend run db:migrate`. Migration 006 adds website settings and classic CAPTCHA credentials. Migration 007 adds the localhost development restriction. Both preserve existing configuration. `schema_migrations` tracks applied versions. OAuth settings, selections and placements reference the connection for their own service through composite foreign keys. Application accounts and operator accounts should use separate PostgreSQL roles. Give only the trusted Fastify backend role and designated database backup operators access to the credential tables, and use a separate migration role or deployment identity for DDL. The migrations revoke access for `PUBLIC`. Admin changes also appear in the existing `audit_logs` table. Classic reCAPTCHA secrets reuse the existing backend `ENCRYPTION_KEY`.

## Implementation files

| Files | Purpose |
| --- | --- |
| `app/admin/(dashboard)/google-integrations/page.tsx`, `components/admin/GoogleWebsiteSettings.tsx`, `components/admin/RecaptchaPanel.tsx` | Present the independent website and CAPTCHA settings inside the existing integration tab. |
| `backend/src/google/website-contracts.ts`, `backend/src/google/website.ts`, `backend/src/google/contracts.ts`, `backend/src/google/integrations.ts`, `backend/src/routes/google.ts` | Validate and audit website settings, check Search Console records, compose public-safe config with legacy OAuth settings, and generate ads.txt. |
| `backend/src/google/recaptcha-contracts.ts`, `backend/src/google/recaptcha.ts`, `backend/src/app.ts`, `backend/src/routes/auth.ts`, `backend/src/routes/forms.ts` | Validate CAPTCHA configuration, protect credentials and verify Google tokens for protected submissions. |
| `app/admin/(auth)/login/page.tsx`, `app/admin/(auth)/register/page.tsx`, `components/public/recaptcha.ts`, `components/public/FormRenderer.tsx`, `next.config.ts` | Request challenges on the supported forms and permit reCAPTCHA assets on the two auth routes. |
| `components/public/GoogleWebsite.tsx`, `components/public/google-auth-event.ts`, `components/public/CodeManagerInjector.tsx`, `app/(public)/layout.tsx`, `app/(public)/blog/[slug]/page.tsx`, `app/ads.txt/route.ts` | Render consented assets and ad units, avoid duplicate tags, forward optional event names, and expose the public ads.txt route. |
| `backend/src/db/migrations/006_google_website_settings.sql`, `backend/src/db/migrations/007_google_recaptcha_development.sql`, `backend/tests/google.test.ts` | Extend existing PostgreSQL storage and regression-test settings, authorization, token validation and backup restore. |

`google_oauth_connections.encrypted_refresh_token` uses AES-256-GCM with a unique 96-bit IV and authenticated service and account identifiers. Google access tokens are kept in backend process memory only. Disconnect clears the local credential and disables the service. The backend revokes the Google grant when its last active connection for that account disconnects because revocation affects the account's other scopes for the same Google project. The activity log records revocation failures with a status code. [Google OAuth token revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)

## Backup and recovery

1. Include the complete ContentFlow database and its migration history in the regular PostgreSQL backup schedule. Use an encrypted backup destination with restricted access. Keep the backup service's credentials in your secrets manager and use a libpq service definition or passfile for the commands.
2. Retain versioned copies of `TOKEN_ENCRYPTION_KEY` and `ENCRYPTION_KEY` in separate secret-manager storage. Record which key versions correspond to the database backup date. Keep the Google OAuth client configuration in its deployment secret store.
3. Restore into a new recovery database with the Google backend feature flags off. Compare integration settings, placement counts, and migration versions against the backup manifest. Reconcile account disconnects and Google revocations that occurred after the snapshot before enabling Google services. If that history is unavailable, require the affected accounts to reconnect before publishing restored configurations. Keep staging and production Google credentials separate.

```powershell
pg_dump --format=custom --dbname=service=contentflow-backup --file="<encrypted-backup-directory>/contentflow.dump"
pg_restore --exit-on-error --single-transaction --dbname=service=contentflow-recovery "<encrypted-backup-directory>/contentflow.dump"
```

The recovery test uses mock Google responses and creates and removes two disposable databases on the loopback server configured in `backend/.env`. The PostgreSQL test account needs permission to create databases. The test covers foreign keys, saved settings, restored ciphertext, decryption with the original key, decryption failure with a different key, token rotation, revocation, and reCAPTCHA form enforcement. [PostgreSQL backup and restore docs](https://www.postgresql.org/docs/current/backup-dump.html)

```powershell
$env:GOOGLE_TEST_POSTGRES_BIN = '<directory containing pg_dump and pg_restore>'
npm.cmd --prefix backend run test:google
Remove-Item Env:GOOGLE_TEST_POSTGRES_BIN
```
