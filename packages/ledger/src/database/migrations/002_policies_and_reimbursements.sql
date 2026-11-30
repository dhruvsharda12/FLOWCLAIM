CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_claim ON ledger_entries(claim_id);
CREATE TABLE IF NOT EXISTS expense_policies(
 policy_id VARCHAR(64) NOT NULL,
 version INTEGER NOT NULL CHECK(version>0),
 definition JSONB NOT NULL,
 is_active BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(policy_id,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_policy ON expense_policies(is_active) WHERE is_active;
CREATE TABLE IF NOT EXISTS reimbursements(
 claim_id VARCHAR(64) PRIMARY KEY REFERENCES ledger_entries(claim_id),
 ledger_entry_id VARCHAR(64) NOT NULL UNIQUE REFERENCES ledger_entries(entry_id),
 payment_reference VARCHAR(128) NOT NULL UNIQUE,
 recorded_by VARCHAR(64) NOT NULL,
 paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
