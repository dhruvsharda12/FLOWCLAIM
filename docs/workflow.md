# Claim workflow

An employee uploads an owned receipt and submits a claim. The worker reserves exact SHA-256 fingerprints, computes image dHash where available, extracts receipt fields with local OCR, checks claimed total, date and currency, checks possible semantic duplicates, evaluates policy rules, scores anomalous spending and selects audits using a stable keyed hash.

Typical states: DRAFT → QUEUED → SCREENING → PARSING → POLICY_CHECK → ANOMALY_CHECK → FINANCIAL_CHECK → APPROVED → PAID.

## Trace a claim in code

1. The [claim controller](../backend2/src/modules/claims/claim.controller.js) saves an employee's draft and queues a job for the current claim revision.
2. The [claim processor](../worker/src/processors/processClaim.js) starts from the persisted state. It stores the evidence for each stage through the [worker API](../backend2/src/routes/internal.routes.js) before advancing.
3. The [manager routes](../backend2/src/modules/managers/manager.routes.js) record decisions for assigned employees. The [manager approval processor](../worker/src/processors/commitManagerApproval.js) verifies the recorded decision and required evidence before committing.
4. The [ledger transaction](../packages/ledger/src/transactions/commit-claim.js) checks the monthly budget and records the commitment. The [finance routes](../backend2/src/modules/finance/finance.routes.js) record an external reimbursement separately.

## Exceptions

Exceptions: NEEDS_CORRECTION (employee revises and resubmits), POSSIBLE_DUPLICATE (manager reviews suspicion), NEEDS_REVIEW (policy, anomaly, audit or missing visual evidence), REJECTED. Exact duplicates cannot be cleared as mere suspicions. Revisions protect against stale jobs. The financial commit is atomic and idempotent in PostgreSQL. APPROVED means committed funds; PAID means finance confirmed an external full reimbursement.

Default policy uses INR, a 90-day receipt-age restriction, a ₹2,500 food per-claim review threshold and a ₹15,000 high-value review threshold. These are starter rules, not a company's established policy. Default random audit rate is 5% (configurable). PDFs do not receive an image dHash and are sent for review when otherwise eligible.
