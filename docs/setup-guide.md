# Local setup

## Run the packaged site

Use Docker Compose to run the production frontend, API, worker, and data services together at `http://localhost:8080`. This stack uses its own named volumes and shared service settings. It reads the dedicated Compose environment file.

1. Copy `infrastructure/docker/site.env.example` to `infrastructure/docker/site.env`. Set three independent random hexadecimal secrets and Gmail SMTP credentials. Generate each secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
2. Run `npm run site:up` from the repository root.
3. Set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in your shell for the initial admin. Run `npm run site:bootstrap-admin`. Remove the bootstrap variables from the shell afterwards.
4. Open `http://localhost:8080/admin`. Register staff accounts, activate them in Administration, assign employee managers, and give a finance manager access to allocate budgets. Use a receipt dated within the active policy's age limit and a matching claim to exercise automatic approval.

Only the loopback web port is published. The web server serves the React routes, forwards browser API requests, and keeps the worker API on the container network. Use `npm run site:stop` to stop the services while retaining their data. To host for staff, configure your company HTTPS endpoint, set `SITE_FRONTEND_URL` to that origin for password reset links, and configure real SMTP credentials.

## Run the development services separately

Install Node.js 24 LTS and npm. From the root run `npm run setup`. For local services, run `docker compose -f infrastructure/docker/compose.yml up -d`; alternatively use your own PostgreSQL, MongoDB and a persistent Redis instance supporting BullMQ. Do not point development or integration tests at a production database.

On PowerShell:

```powershell
Copy-Item backend2/.env.example backend2/.env
Copy-Item worker/.env.example worker/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run the secret generator twice for independent JWT_SECRET and INTERNAL_API_TOKEN values. Copy INTERNAL_API_TOKEN to the worker environment. Configure MongoDB, PostgreSQL, Redis, and Gmail credentials in the API environment. Configure PostgreSQL and Redis in the worker environment. Never commit secrets.

Install Python 3, Tesseract with English language data, and Poppler's `pdftoppm`. If they are outside PATH, set `OCR_PYTHON`, `OCR_TESSERACT`, and `OCR_PDFTOPPM` to executable paths in `worker/.env`. The worker performs OCR locally on PNG, JPEG, and PDFs of up to three pages. It looks for printed INR currency, a merchant, a labeled date, and a labeled total. It interprets non-ISO numeric dates as day-first. Claims with missing or conflicting core fields need correction. A policy that requires tax or line-item count needs explicit evidence for that field.

Before first sign-in set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD and optional BOOTSTRAP_ADMIN_NAME in backend2/.env, then run `npm run bootstrap:admin`. Remove the bootstrap password afterwards. This command is intended for initial admin creation, not ordinary registration.
Open `/admin` or use **Administrator sign-in** on the login screen. With an active administrator account, **Administration → Processing queue** shows connected verification workers and flags missing budgets for the current month.

The API and worker must use the same PostgreSQL database and Redis database, with matching internal API tokens. For a fully local setup, use the Compose endpoints in both files. On Windows, check local listeners with `Test-NetConnection 127.0.0.1 -Port 5432` and `Test-NetConnection 127.0.0.1 -Port 6379`. A refused TCP connection means the endpoint rejected the connection before database authentication. Use `/api/health` on the API to check all three data services.

Run in separate terminals from root:

- `npm run dev:backend` (port 5000, runs migrations before listening)
- `npm run dev:worker` (after API starts)
- `npm run dev:frontend` (port 5173)

Register new accounts. An administrator activates them, assigns roles and manager employee IDs. Finance creates monthly budgets for employees before claims are committed. Test uploads with non-sensitive receipts.
Automatic approval requires a worker connected to the API's queue, sufficient budget for the employee and expense month, and a claim that passes receipt, duplicate, policy, anomaly, and audit checks.

## Verification

Run `npm test`, `npm run test:backend`, and `npm run build:frontend`. The integration test requires disposable PostgreSQL and MongoDB databases named with the suffix _test, a dedicated Redis instance, loopback endpoints, and RUN_INTEGRATION=1. See the CI workflow for test-only environment values. Set RUN_OCR_INTEGRATION=1 to use the real BullMQ worker and local OCR. SMTP requires a separate smoke test.

Run the Python parser tests from `worker/ocr` with `python -B -m unittest`. To measure receipt mismatch detection, run `npm --prefix worker run evaluate:ocr -- <manifest.json>` with a held-out set containing both matches and mismatches. Each manifest entry has `file` (relative to the manifest), `contentType`, `claim` containing `totalMinor`, `currency`, and `transactionDate`, and the independently labeled boolean `mismatch`. An unreadable receipt counts against accuracy and coverage. Precision measures how many flagged mismatches were correct. The command exits unsuccessfully below 90% accuracy or precision and also reports recall.

Existing package-lock files may need updating after dependency installation. Existing database users and historical claims may not match the refactored schema; use a fresh development environment or plan a migration after backing up data.
