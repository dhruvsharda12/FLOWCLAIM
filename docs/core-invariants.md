# FlowClaim core invariants

- Submission queues verification; it is not approval.
- AI extracts evidence and explains decisions; it cannot authorize money.
- Missing extraction, policy, anomaly or ledger dependencies must fail closed.
- Approval requires a real PostgreSQL ledger commitment with a stable claim idempotency key.
- Receipt evidence must be server-owned and private.
- Manager review cannot bypass hard financial constraints.
- Tests must verify actual persisted financial effects, not fabricated transaction IDs.

This branch is an incremental refactor. Do not deploy until the internal API, queue, storage, database migrations, worker and role-specific APIs have been integrated and tested together.
