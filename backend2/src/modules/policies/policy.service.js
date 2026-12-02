import { randomUUID } from "node:crypto";
import { validatePolicy } from "../../../../packages/policy-engine/src/index.js";
const rule = (ruleId, code, description, severity, condition) => ({
  ruleId,
  code,
  description,
  severity,
  dependsOn: [],
  condition
});
export const activePolicy = Object.freeze({
  policyId: "corporate-default",
  version: 1,
  name: "Default expense policy",
  status: "ACTIVE",
  rules: [rule("amount", "AMOUNT_MISMATCH", "Claim must match receipt total", "BLOCKING", {
    field: "derived.claimedMatchesReceipt",
    op: "eq",
    value: true
  }), rule("currency", "CURRENCY_MISMATCH", "INR receipts only", "BLOCKING", {
    field: "receipt.currency",
    op: "eq",
    value: "INR"
  }), rule("age", "RECEIPT_TOO_OLD", "Receipt must be within 90 days", "BLOCKING", {
    all: [{
      field: "derived.receiptAgeDays",
      op: "gte",
      value: 0
    }, {
      field: "derived.receiptAgeDays",
      op: "lte",
      value: 90
    }]
  }), rule("meal", "MEAL_CLAIM_LIMIT", "Food claim exceeds per-claim limit of INR 2500", "REVIEW", {
    any: [{
      field: "claim.category",
      op: "neq",
      value: "Food"
    }, {
      field: "claim.claimedAmountMinor",
      op: "lte",
      value: 250000
    }]
  }), rule("high", "HIGH_VALUE", "Claim exceeds automatic review threshold", "REVIEW", {
    field: "claim.claimedAmountMinor",
    op: "lte",
    value: 1500000
  })]
});
const validation = validatePolicy(activePolicy);
if (!validation.ok) throw new Error("Invalid default policy: " + JSON.stringify(validation.errors));
import pool from "../../config/postgresql.js";
export async function initializePolicies() {
  await pool.query("INSERT INTO expense_policies(policy_id,version,definition,is_active) VALUES($1,$2,$3,true) ON CONFLICT(policy_id,version) DO NOTHING", [activePolicy.policyId, activePolicy.version, JSON.stringify(activePolicy)]);
}
export async function getActivePolicy() {
  const {
    rows
  } = await pool.query("SELECT definition FROM expense_policies WHERE is_active=true");
  if (rows.length !== 1) throw new Error("Expected exactly one active policy");
  const policy = rows[0].definition;
  if (!validatePolicy(policy).ok) throw new Error("Persisted policy failed validation");
  return policy;
}
export async function publishPolicy(definition, actor) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE expense_policies IN EXCLUSIVE MODE");
    const {
      rows
    } = await client.query("SELECT COALESCE(MAX(version),0) AS latest FROM expense_policies WHERE policy_id=$1", [activePolicy.policyId]);
    const policy = {
      policyId: activePolicy.policyId,
      version: Number(rows[0].latest) + 1,
      name: definition.name,
      status: "ACTIVE",
      rules: definition.rules
    };
    const validation = validatePolicy(policy);
    if (!validation.ok || !policy.rules.length) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        errors: validation.errors || [{
          message: "At least one rule is required"
        }]
      };
    }
    await client.query("UPDATE expense_policies SET is_active=false WHERE is_active=true");
    await client.query("INSERT INTO expense_policies(policy_id,version,definition,is_active) VALUES($1,$2,$3,true)", [policy.policyId, policy.version, JSON.stringify(policy)]);
    await client.query("INSERT INTO audit_events(id,actor,action,detail) VALUES($1,$2,'POLICY_PUBLISHED',$3)", [randomUUID(), actor, JSON.stringify({
      policyId: policy.policyId,
      version: policy.version
    })]);
    await client.query("COMMIT");
    return {
      ok: true,
      policy
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
