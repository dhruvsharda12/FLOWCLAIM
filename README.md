# FlowClaim

FlowClaim verifies employee expense claims against receipt evidence, company policy, and available budgets. Employees submit claims, managers resolve exceptions, and finance teams record reimbursements after payment.

## Live demo

**[Open FlowClaim on Vercel](https://flowclaim-dhruv-shardas-projects.vercel.app)**

The frontend is hosted on Vercel and the API on Render. The full claim verification workflow also requires a running OCR background worker.

## Find your way around

| If you want to change… | Start here |
| --- | --- |
| Sign-in, claim submission, or role-specific API endpoints | [API routes](backend2/src/routes/index.js) and [API modules](backend2/src/modules/) |
| Employee, manager, finance, or admin screens | [Frontend routes](frontend/src/App.jsx) and the [frontend guide](frontend/README.md) |
| Receipt checks and claim state changes | [Claim processor](worker/src/processors/processClaim.js) and [claim workflow](docs/workflow.md) |
| Duplicate detection, policy rules, or anomaly scoring | [Shared packages](packages/) |
| Monthly budgets and financial commitments | [Ledger package](packages/ledger/src/index.js) and [database schema](docs/database-schema.md) |
| Docker setup or CI | [Docker configuration](infrastructure/docker/) and [CI workflow](.github/workflows/ci.yml) |

## Start locally

For the production-build site with an isolated API, database stack, and OCR worker, follow [Run the packaged site](docs/setup-guide.md#run-the-packaged-site).

Use Node.js 24 LTS and npm. FlowClaim uses MongoDB, PostgreSQL, and BullMQ-compatible Redis. The worker runs receipt OCR locally using Python, Tesseract with English language data, and Poppler. Gmail SMTP is used for password reset.

1. Run `npm run setup` in the repository root. This refreshes dependency lockfiles where dependencies changed.
2. Copy `backend2/.env.example` to `backend2/.env` and `worker/.env.example` to `worker/.env`. Configure both, using the same INTERNAL_API_TOKEN, DATABASE_URL and REDIS_URL. Keep secrets untracked. See [setup](docs/setup-guide.md).
3. Optional local databases: `docker compose -f infrastructure/docker/compose.yml up -d`.
4. Bootstrap the first admin using the documented environment variables and `npm run bootstrap:admin`.
5. In three separate root terminals run `npm run dev:backend`, `npm run dev:worker`, `npm run dev:frontend`. Start the API first and wait for migrations to finish.
6. Visit http://localhost:5173. Activate registered accounts through admin, assign managers to employees, and create finance budgets before submitting claims.

## Core workflow

Private receipt upload → exact/perceptual duplicate detection → local OCR → deterministic amount/date/currency verification → policy DAG → historical anomaly scoring → random audit/manager review when required → atomic PostgreSQL budget and ledger transaction → approval. Finance records external settlement separately.

AI never authorizes money. Duplicate suspicions are not proof of fraud. Exact duplicates cannot bypass review through a manager override. A confirmed ledger commitment is required for approval.

## Validation

- `npm test` runs the algorithm and worker unit tests.
- `npm run test:backend` runs the API unit tests.
- `npm run test:integration` runs the database integration tests with the [isolated test settings](docs/setup-guide.md#verification).
- `npm --prefix frontend run lint` checks the frontend with ESLint.
- `npm run build:frontend` builds the production frontend.

GitHub Actions configuration is included. Passing CI and live service smoke tests are required before deployment; code presence alone is not proof of a successful run.

[Architecture](docs/architecture.md) · [Workflow](docs/workflow.md) · [API](docs/api-contracts.md) · [Storage](docs/database-schema.md)

## Scope and migration

Use a fresh development database or take backups before switching from the original prototype. Legacy financial records are not migrated automatically. This system uses INR and stores private receipt binaries in MongoDB (10 MB limit); no AWS account is required. Finance records a full external reimbursement using its reference; the application does not transfer funds, integrate a bank, or support partial-payment reconciliation.
