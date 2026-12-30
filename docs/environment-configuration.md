# Environment configuration and secret handling

## Configuration ownership

| Area | Location / owner |
| --- | --- |
| Frontend public site/API origins | Root `.env.local`, or hosting environment: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_URL` |
| Frontend server-side routing | Root `.env.local`: `API_INTERNAL_URL`, optional `CONTENTFLOW_API_FORWARD_URL`, server-only `REVALIDATE_SECRET` |
| Database/cache | `backend/.env` or secure backend deployment environment: `DATABASE_URL`, `REDIS_URL`, TLS and optional pool/hosted database controls |
| Backend origins and runtime | Backend environment: `NODE_ENV`, `PORT`, `CORS_ORIGINS`, site origin, feature flags |
| Session and encryption | Backend environment: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECRET`, `ENCRYPTION_KEY`, `TOKEN_ENCRYPTION_KEY`, `SESSION_SECRET`, `REVALIDATE_SECRET` |
| Google OAuth and API access | Backend environment: OAuth client credentials, redirect URI, API feature flags, optional reCAPTCHA project/API key; identities, website settings and connected account tokens remain managed by existing Admin/DB flows |
| Worker and optional integrations | Backend environment: worker/cron/webhook secrets, upload-scanner credentials, optional GitHub QA credentials |
| Next.js vitals reporting | Optional root `.env.local`: public sampling fraction and server-side private vitals directory |
| Cloudinary | Media Library → Cloudinary. Cloud name, enabled/status, and encrypted credentials are stored in `cf_cloudinary_settings`. No new dotenv credentials; API secret is not returned to the client. |
| SMTP/email | Admin email profiles and provider credentials use existing encrypted database settings. Optional Gmail/Outlook OAuth application client IDs, client secrets, tenant and callback origin are backend environment variables; connected account tokens remain encrypted in the existing database. |
| SEO, analytics and site branding | Existing Admin Panel/database configurations; public IDs/tags may be intentionally rendered, but private service credentials are not public environment variables. |
| Other integrations | Keep existing database-driven settings dynamic; retired/unused storage or AI providers need no fabricated keys. |

Backend dotenv loading is explicit in `backend/src/config/env.ts`, followed by Zod validation. Platform environment variables take precedence over backend dotenv defaults. Next.js automatically loads root `.env.local` in development and normal production execution; production hosting should inject values rather than deploy that file. Automated tests use isolated fixture configurations rather than local secrets.

### Local vs production

- Root frontend `.env.local` is for running the site locally. The backend `.env` is the Fastify local config.
- Optional existing backend `.env.local`, `.env.supabase`, and `.env.supabase.runtime` are preserved, but are not automatically loaded by the explicit Fastify dotenv loader. Do not activate retired/alternate database settings accidentally.
- Hosted database cutovers are opt-in through documented backend environment variables. Keep the active database, existing keys and session settings stable. Encryption keys must remain the same to decrypt saved Cloudinary/email credentials; rotating them requires a separate planned migration.
- `REVALIDATE_SECRET` must match between frontend server and backend. No `NEXT_PUBLIC_` prefix for it or other server-only credentials. Public prefixed values are inlined into browser bundles by Next.js.
- Production configuration belongs to each deployment provider's encrypted environment management. Preserve current root directories, domains, CORS and build commands. Set secure TLS for remote cache/database per existing validation.

### Source and Git hygiene

Only `.env.example` templates are tracked. Real dotenv files, private keys, credential JSON, provider deployment metadata, dumps, logs and backups are ignored. Never print or paste actual values into chat, terminal logs, screenshots, documentation or commits. The secret guard checks tracked and working-tree candidate files and known provider-token patterns without displaying matched values. Git hooks and CI provide additional checks. A clean scan is not a guarantee against all possible leaked secrets; investigate and rotate any verified exposure separately.

### Safe verification

1. Check `npm run check:secrets`, `npm run test:all` and isolated frontend/backend builds.
2. Use local HTTP smoke checks and disposable PostgreSQL fixtures to verify existing features without mutating live content.
3. Existing Admin settings are not migrated on startup; Cloudinary migration remains an explicit admin-triggered operation.
4. Confirm real third-party integration health with configured accounts when authorized. A mocked test does not prove external credentials are valid.

Recovery-only CONTENTFLOW_BACKUP_PASSPHRASE is an operator-supplied temporary process variable, not a persistent application configuration. Keep test-only fixture flags and local QA paths out of the production environment.
