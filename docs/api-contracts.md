# API surface

All application paths start with /api; authentication and health endpoints are public where appropriate. Protected endpoints validate JWT and account activation.

- /auth: registration, sign-in, forgot/reset password.
- /profile: current authenticated identity.
- /receipts: private uploads and authorized receipt downloads.
- /claims: employee-owned claim creation, submission, listing and correction.
- /manager/claims: assigned review queue and reasoned decisions.
- /finance/budgets, /finance/ledger, /finance/audit, /finance/reimbursements: finance-only financial operations.
- /admin: account activation, role and manager assignment, policy publishing, queue health/retries.

Worker-only /internal endpoints use a dedicated bearer token and provide receipt retrieval, claim processing context, reservation, stage persistence, revision-aware state transitions, policy/history and reconciliation. Check the router source for exact HTTP methods and payload validators. Monetary amounts are integer paise.
