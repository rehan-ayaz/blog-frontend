# ContentFlow CMS

ContentFlow is a Next.js App Router website and admin panel backed by a Fastify/TypeScript API, PostgreSQL and Redis.

## Repository layout

The repository root is the Next.js frontend root. It is intentionally **not** nested in another frontend directory: Next.js routing, @/* imports, public assets, shared backend contracts, CI and existing hosting configuration depend on this layout.

```text
contentflow/
├── app/                         # Next.js website, admin and API route handlers
│   ├── (public)/
│   ├── admin/
│   └── api/
├── components/
│   ├── admin/
│   └── public/
├── lib/                         # API clients, types, helpers, hooks and contracts
├── public/                      # Public static assets
├── backend/
│   ├── src/
│   │   ├── config/              # Validated environment configuration
│   │   ├── routes/              # Fastify HTTP routes
│   │   ├── plugins/             # Authentication and request protection
│   │   ├── db/                  # Pool, schema, migrations, seed
│   │   ├── cache/               # Redis/cache utilities
│   │   ├── google/              # Google integration contracts/services
│   │   ├── utils/               # Shared backend utilities
│   │   └── *.ts                 # Existing domain services and server entry
│   ├── ops/                     # Database operation scripts
│   ├── scripts/
│   ├── tests/
│   ├── .env                     # Private, local only
│   ├── .env.example
│   └── package.json
├── admin/                       # Historical design/planning documents (not runtime)
├── docs/
├── scripts/                     # Local startup, QA and Git secret checks
├── tests/
├── .github/workflows/
├── .githooks/
├── .env.local                   # Private Next.js local configuration
├── .env.example
├── .gitignore
├── next.config.ts
├── middleware.ts
├── tsconfig.json
└── package.json
```

Keep source directories and filenames stable. New code should follow the existing domain conventions; moving existing services merely to create an empty abstraction is not a maintenance improvement.

## Environment configuration

Use the safe variable lists in [.env.example](.env.example) and [backend/.env.example](backend/.env.example). For a fresh local installation, create the private files from these examples and supply your own values. In an existing installation, **never overwrite or regenerate** working credentials.

See [Environment configuration and secret handling](docs/environment-configuration.md) for variable ownership, settings that remain dynamic and secure deployment notes.

## Run and verify

Use the existing local database and cache configuration. Run from the repository root:

```sh
npm ci
npm --prefix backend ci
npm run dev:api
# In another terminal:
npm run dev -- --hostname 127.0.0.1 --port 3000
```

For an existing working installation, dependencies do not need reinstalling unless package files changed. See [local runtime](docs/local-cms-runtime.md) before restarting services or building. Do not run schema migrations, seed, reset or restore on a populated database without a separate plan and backup.

```sh
npm run check:secrets
npm run test:all
node scripts/qa-runner.mjs --suite backend-build
node scripts/qa-runner.mjs --suite frontend-build
```

QA builds use an isolated snapshot so they do not overwrite the development server's build outputs. Optional PostgreSQL integration checks explicitly use disposable fixture databases; never use a production database for tests.

Production hosting: keep the Next.js project root and Fastify backend root as currently configured, supply environment variables using each hosting provider's secure environment configuration, and do not publish local dotenv files or backups. No deployment is needed for database-backed Admin Panel settings changes.
