# Local ContentFlow runtime

Use the existing PostgreSQL database at `127.0.0.1:5433` and Redis at `127.0.0.1:6379`. Preserve the existing database, media files and environment encryption keys. Do not initialize a new database, seed accounts or run migrations as part of an ordinary restart.

1. From the project root, run `npm run dev:api`. The local launcher listens at `127.0.0.1:4000`, verifies a loopback database, disables hosted database selection and scheduled publishing, and uses Redis logical DB 14.
2. In another terminal, run `npm run dev -- --hostname 127.0.0.1 --port 3000`. The root frontend `.env.local` uses the API at `http://127.0.0.1:4000`.
3. Open `http://127.0.0.1:3000/cf-panel`. Both `http://127.0.0.1:4000/api/health` and `http://127.0.0.1:3000/api/health` should report `db: true` and `redis: true`.

Use numeric loopback URLs consistently because sign-in cookies are hostname-specific. The local launcher accepts a different explicit port, for example `node scripts/local-api.mjs 4001`, if the frontend API settings are changed to the same port.

Media uploads use PostgreSQL `media_file_contents`; form attachments use private `form_private_uploads` records. Downloads retain authentication, authorization, file validation, scanning and quotas. The configured scanner is still required for new uploads: an unavailable scanner does not make files public. Existing external image links remain external links. Article speech uses browser/device voices.

Build with `npm --prefix backend run build` and `npm run build`. Stop the development frontend before a production build because they share `.next`. Use `npm start -- --hostname 127.0.0.1 --port 3000` to preview a completed frontend production build; the local API must remain running.

Run `node scripts/security-regression.mjs --all`, `npm run typecheck` and `npm run lint` for source checks. Database integration tests must explicitly select their disposable fixture mode. Do not flush shared Redis or test a restore against the application's database.

The rollback source archive, local database dump and original environment copies made during the local-runtime migration are retained privately under `.contentflow-verification/local-only-safety`. Do not publish that directory. Historical analytics and backups are retained as records, not runtime integration.
