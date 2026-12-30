# ContentFlow Cloudinary integration

## Safe rollout
1. Create a complete backup via Admin Panel → Backup before deploying the additive database schema.
2. Apply the database schema on the intended environment using the existing migration command: `npm --prefix backend run db:migrate`. The new migration is `031_cloudinary_media.sql`. No old media records, original bytes, or URLs are removed.
3. Start/rebuild the backend and front end in the normal workflow. Sign in as an administrator, open Media Library → Cloudinary, enter the Cloud Name, API Key and API Secret, click Test Connection, and Save Settings with Enable selected. The credentials never appear in API responses; both API key and secret are encrypted with the server's existing encryption key.
4. Upload a test image using Media Library or any existing image picker. Confirm the attachment shows Cloudinary URL/public ID and that its original CMS URL works (also try the original download). Non-image media keeps the existing secure database upload flow.
5. **Migration is separate.** Start Migration requires explicit confirmation. The page processes one item at a time, with stored progress and failure logs. Closing the page or pressing Pause stops after the current step. Resume and Retry Failed are explicit operations. No remote or local file is automatically deleted.
6. Before each transfer an independent original-byte, metadata and reference snapshot is written to the database. The signed Cloudinary response and delivered image are verified before an asset is marked migrated. Retries use deterministic IDs without overwrite. The original database copy remains available. Existing database media references retain their stable CMS URLs. For locally referenced images, exact known image fields (featured and OG image, category image, user avatar, scalar branding settings) are updated only after verification, and old static files remain untouched. Arbitrary HTML, JSON settings, and external URLs are deliberately not rewritten; registered local paths and exact locally referenced image fields are supported.

## Local legacy storage
The backend only reads registered/same-origin `/images/…` or `/uploads/…` image paths from the existing repository public or backend storage roots, or an optionally configured `CONTENTFLOW_LEGACY_MEDIA_ROOT` (an absolute directory containing images/ and uploads/). It validates extension, size, content, scanner verdict, resolved real path and containment; it never fetches arbitrary remote URLs. In a split deployment, make the legacy media root available to the backend before migrating. Missing/unsupported files remain untouched with an error or skipped status. The existing media library can register local images not otherwise referenced.

## Delivery and rollback
The public CMS URL remains canonical. When Cloudinary is enabled, an ordinary public image request redirects only to its verified Cloudinary delivery URL. The same CMS URL with `?local=1`, a download or a range request uses the original validated database copy. Disable Cloudinary in Media Library → Cloudinary to restore local delivery and future local uploads without deleting remote assets. Failed uploads do not publish a media record or overwrite existing files. A provider upload followed by a database failure may leave an unreferenced remote asset; retry uses the same deterministic ID, and no automatic destructive cleanup takes place. Keeping backup copies deliberately uses additional database storage.

## Test commands
- `cd backend && node scripts/test-runner.mjs tests/cloudinary.test.ts` — provider and mutation handler mock fixtures, no real account calls.
- `cd backend && node scripts/test-runner.mjs tests/cloudinary-postgres.test.ts` — skipped unless the local disposable fixture gate is enabled.
- On an available **loopback-only** PostgreSQL service, set `CONTENTFLOW_TEST_LOCAL_FIXTURES=1` and run the PostgreSQL test. It creates and drops a uniquely named fixture database only. It still mocks Cloudinary: actual verification of your Cloudinary account requires Test Connection in the admin UI.
- Never commit credentials or put them in client environment variables.

Cloudinary REST API references: [Upload API](https://cloudinary.com/documentation/image_upload_api_reference), [Admin API](https://cloudinary.com/documentation/admin_api), [Response signatures](https://cloudinary.com/documentation/response_signatures).

