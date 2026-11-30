# Local setup

Install Node.js 24 LTS and npm. From the root run `npm run setup`. For local services, run `docker compose -f infrastructure/docker/compose.yml up -d`; alternatively use your own PostgreSQL, MongoDB and a persistent Redis instance supporting BullMQ. Do not point development or integration tests at a production database.

On PowerShell:

```powershell
Copy-Item backend2/.env.example backend2/.env
Copy-Item worker/.env.example worker/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run the secret generator twice: one independent secret for JWT_SECRET and another for INTERNAL_API_TOKEN. Copy the latter to the worker environment. Set real MongoDB and PostgreSQL URLs, Redis URL, Gmail address and app password in the API environment; configure PostgreSQL, Redis, Gemini key and model in the worker environment. Use an available Gemini multimodal model supporting structured responses. Never commit secrets.

Before first sign-in set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD and optional BOOTSTRAP_ADMIN_NAME in backend2/.env, then run `npm run bootstrap:admin`. Remove the bootstrap password afterwards. This command is intended for initial admin creation, not ordinary registration.

Run in separate terminals from root:

- `npm run dev:backend` (port 5000, runs migrations before listening)
- `npm run dev:worker` (after API starts)
- `npm run dev:frontend` (port 5173)

Register new accounts. An administrator activates them, assigns roles and manager employee IDs. Finance creates monthly budgets for employees before claims are committed. Test uploads with non-sensitive receipts.

## Verification

Run `npm test`, `npm run test:backend`, and `npm run build:frontend`. Integration test requires disposable PostgreSQL/MongoDB databases named with the suffix _test, Redis, and RUN_INTEGRATION=1. See the CI workflow for test-only environment values. The integration test uses explicit Gemini/fraud test adapters; live Gemini, genuine receipt images and SMTP require separate smoke tests. Never interpret fixture-based results as live AI verification.

Existing package-lock files may need updating after dependency installation. Existing database users and historical claims may not match the refactored schema; use a fresh development environment or plan a migration after backing up data.
