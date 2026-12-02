# Public demo deployment: Vercel + Render

Use separate demo databases and fictional receipts. These instructions do not provision services automatically. Confirm prices in the hosting dashboards before creation.

## API (Render web service)
Connect the GitHub fork and main branch. Select Docker runtime, leave Root Directory blank (repository root), Dockerfile Path infrastructure/docker/render-api.Dockerfile, Docker Build Context ., Health Check Path /api/health. Set BIND_HOST=0.0.0.0, PORT=10000, TRUST_PROXY_HOPS=1, MONGO_URI, DATABASE_URL, REDIS_URL, JWT_SECRET, INTERNAL_API_TOKEN, FRONTEND_URL (exact HTTPS Vercel origin, no trailing slash), EMAIL_USER, EMAIL_PASS and MAIL_ENABLED. Use separate random JWT and internal secrets, each at least 32 characters. Choose an HTTPS-capable cloud Redis connection string, redis:// or rediss://, not the REST endpoint. MongoDB Atlas must allow Render's outbound IP ranges. API and worker must share the same database and Redis settings. No secrets go into Git.

For a free API service set MAIL_ENABLED=false because Render blocks Gmail SMTP on free instances. The current validator still requires EMAIL_USER and EMAIL_PASS; use a non-real placeholder such as disabled@example.com and disabled when email is disabled. Paid API instances can use Gmail SMTP with real app credentials.

## Frontend (Vercel)
Import the same repository, production branch main, Root Directory frontend, Framework Vite, Install Command npm ci, Build Command npm run build, Output Directory dist, Node.js 24.x if available. Set VITE_API_URL to the actual public Render HTTPS URL followed by /api (no trailing slash). Deploy. Update FRONTEND_URL on Render to the exact final Vercel origin and redeploy the API. Frontend environment variables are public; never set database credentials or JWT/internal secrets there. frontend/vercel.json enables SPA deep links.

## Worker (Render background worker)
A background worker requires a paid compute plan. Choose Docker, same region as API, main branch, blank Root Directory, Dockerfile Path infrastructure/docker/render-worker.Dockerfile, Docker Build Context `.`` (repository root). Do not override the Docker CMD. Set DATABASE_URL, REDIS_URL and INTERNAL_API_TOKEN to the same values as the API; INTERNAL_API_URL to the API HTTPS URL plus /internal (or http://<actual-private-host>:10000/internal for a paid API on the same private network). Set WORKER_CONCURRENCY=1 initially, HAMMING_THRESHOLD=5, AUDIT_RATE=5. The Docker image installs local Python, Tesseract and Poppler. No Gemini key is needed. Start after /api/health returns HTTP 200; the worker checks the API and migrated ledger on startup. Monitor memory usage; OCR may need a larger plan.

## First administrator
For a new demo database, use the existing bootstrap script locally from backend2 with environment values for that deployed demo database, plus BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD. Run npm run bootstrap:admin from the repository root. Keep credentials local and remove bootstrap password afterward. Never run against a production database by accident. If an active administrator already exists, reuse the authorized account instead.

## Verify
Open the deployed frontend and the API /api/health endpoint. Verify worker logs show Ready. Register and activate a test employee, assign a manager, allocate a budget and submit a fictional receipt. Confirm the claim reaches the expected status and that SQL ledger entries and budget deductions agree. Verify receipt downloads and deep-linked pages. If using paid SMTP, test reset links too.

This deployment configuration is not evidence of a successful live deployment; build logs and smoke tests are required. Free API services can sleep and cannot receive private network traffic. A separate background worker is required for the existing asynchronous design.
