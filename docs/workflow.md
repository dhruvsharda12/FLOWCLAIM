# Claim workflow

An employee uploads an owned receipt and submits a claim. The worker reserves exact SHA-256 fingerprints, computes image dHash where available, extracts receipt fields with local OCR, checks claimed total, date and currency, checks possible semantic duplicates, evaluates policy rules, scores anomalous spending and selects audits using a stable keyed hash.

Typical states: DRAFT → QUEUED → SCREENING → PARSING → POLICY_CHECK → ANOMALY_CHECK → FINANCIAL_CHECK → APPROVED → PAID.

Exceptions: NEEDS_CORRECTION (employee revises and resubmits), POSSIBLE_DUPLICATE (manager reviews suspicion), NEEDS_REVIEW (policy, anomaly, audit or missing visual evidence), REJECTED. Exact duplicates cannot be cleared as mere suspicions. Revisions protect against stale jobs. The financial commit is atomic and idempotent in PostgreSQL. APPROVED means committed funds; PAID means finance confirmed an external full reimbursement.

Default policy uses INR, a 90-day receipt-age restriction, a ₹2,500 food per-claim review threshold and a ₹15,000 high-value review threshold. These are starter rules, not a company's established policy. Default random audit rate is 5% (configurable). PDFs do not receive an image dHash and are sent for review when otherwise eligible.
