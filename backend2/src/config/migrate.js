import pool from "./postgresql.js";
import { initializePolicies } from "../modules/policies/policy.service.js";
import { createLedger } from "../../../packages/ledger/src/index.js";
export async function migrate() {
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
 id SERIAL PRIMARY KEY, full_name VARCHAR(255) NOT NULL, email VARCHAR(255) UNIQUE NOT NULL,
 password_hash VARCHAR(255) NOT NULL, employee_id VARCHAR(64) UNIQUE NOT NULL,
 department VARCHAR(100) DEFAULT 'General', role VARCHAR(50) NOT NULL DEFAULT 'employee',
 is_active BOOLEAN NOT NULL DEFAULT TRUE, reset_password_token VARCHAR(64),
 reset_password_expires TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
 );
 ALTER TABLE users ADD COLUMN IF NOT EXISTS manager_employee_id VARCHAR(64) REFERENCES users(employee_id);
 ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
 ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_password_token VARCHAR(64);
 ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_password_expires TIMESTAMPTZ;`);
  await createLedger({
    pool
  }).migrate();
  await initializePolicies();
}
