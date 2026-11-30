# Integration

See [setup](setup-guide.md) and [architecture](architecture.md). The worker authenticates to /internal with INTERNAL_API_TOKEN. Use the same token in the API and worker. Never expose internal routes to unauthenticated clients.

Receipt extraction must return validated structured evidence; invalid or unavailable evidence cannot become approval. Shared packages are integrated via local imports/package dependencies. The worker must be able to reach the API, Redis and PostgreSQL. The frontend uses authenticated REST endpoints with the Vite development proxy.

Live-service checklist: register and activate each role, set a budget, upload a legitimate test receipt, verify extracted fields, check the ledger and budget, retry an identical receipt, test a policy exception, approve an eligible review and record an external reimbursement reference. Check password reset separately. CI and this checklist are release gates.
