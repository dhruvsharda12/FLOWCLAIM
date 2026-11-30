# Architecture

React role-specific workspaces call the authenticated Express API. MongoDB stores claims, private receipt bytes, stage evidence and state transitions. PostgreSQL stores users, budgets, ledger entries, audits, versioned policies and reimbursement confirmations. Redis/BullMQ dispatches retryable jobs; Redis fingerprint indexes accelerate fraud screening but persistent reservation is authoritative for exact duplicates.

The worker extracts structured receipt fields using local Python and Tesseract OCR. Decision summaries use the recorded outcomes and rules. Fraud matching, DAG evaluation, anomaly scoring, audit selection and financial commitment are deterministic. Only the ledger transaction can authorize a monetary commitment. Manager decisions are restricted to assigned employees and must not override confirmed duplicate or blocking-policy checks.

The API and worker are separate processes. The internal worker API requires a dedicated secret; ordinary JWTs are not worker credentials. Cross-database recovery reconciles financial commitments and recorded settlement state. This is not a distributed ACID transaction across MongoDB and PostgreSQL.

Private receipts currently use MongoDB; historical s3Client/storage filenames refer to adapters, not an active S3 integration.
