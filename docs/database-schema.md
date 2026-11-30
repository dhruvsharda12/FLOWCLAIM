# Data ownership

- PostgreSQL: users (employee_id, role, activation, manager_employee_id), monthly budgets, ledger entries with unique idempotency keys, audit events, policy versions and reimbursement confirmations with unique external references.
- MongoDB: claim records with integer minor-unit amounts, state/revision, stage results, transitions, failure records, fingerprint reservations and protected receipt binaries (maximum 10 MB).
- Redis: BullMQ queues and fingerprint indexes. It is not the financial source of truth.

Startup initializes database schema and indexes. SQL migrations reside in the ledger package. Fresh databases are recommended for the refactoring branch; existing prototype data is not automatically converted into approved claims or ledger entries.
