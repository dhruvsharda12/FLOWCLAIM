import { Router } from "express";
import { z } from "zod";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import { createLedger } from "../../../../packages/ledger/src/index.js";
import Claim from "../claims/claim.model.js";
import { randomUUID } from "node:crypto";
const router = Router(),
  ledger = createLedger({
    pool
  });
router.use(auth, role("finance_manager"));
const pagination = q => ({
  page: Math.max(1, Math.min(100000, Math.floor(Number(q.page) || 1))),
  pageSize: Math.max(1, Math.min(100, Math.floor(Number(q.pageSize) || 20)))
});
// List budgets with the finance workspace's filters.
router.get("/budgets", async (req, res) => res.json(await ledger.listBudgets({
  ...pagination(req.query),
  employeeId: typeof req.query.employeeId === "string" ? req.query.employeeId : undefined,
  period: typeof req.query.period === "string" ? req.query.period : undefined
})));
// List the commitments recorded by the ledger.
router.get("/ledger", async (req, res) => res.json(await ledger.listLedgerEntries({
  ...pagination(req.query),
  claimId: typeof req.query.claimId === "string" ? req.query.claimId : undefined,
  employeeId: typeof req.query.employeeId === "string" ? req.query.employeeId : undefined
})));
// Show the audit trail finance can inspect for a claim.
router.get("/audit", async (req, res) => res.json(await ledger.listAudit({
  ...pagination(req.query),
  claimId: typeof req.query.claimId === "string" ? req.query.claimId : undefined
})));
// Set the budget limit for one employee and expense month.
router.post("/budgets", async (req, res) => {
  const p = z.object({
    employeeId: z.string().trim().min(1).max(64),
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    limitMinor: z.number().int().min(0).max(10000000000)
  }).safeParse(req.body);
  if (!p.success) return res.status(400).json({
    message: "Invalid budget"
  });
  const employee = await pool.query("SELECT 1 FROM users WHERE employee_id=$1 AND role='employee' AND is_active=true", [p.data.employeeId]);
  if (!employee.rowCount) return res.status(404).json({
    message: "Active employee not found"
  });
  try {
    return res.status(201).json(await ledger.upsertBudget({
      ...p.data,
      actor: req.user.employeeId
    }));
  } catch (e) {
    if (e.message.startsWith("Cannot update budget")) return res.status(409).json({
      message: "Budget cannot be less than committed spending"
    });
    throw e;
  }
});
// List approved claims and recorded reimbursements.
router.get("/reimbursements", async (req, res) => {
  const {
    page,
    pageSize
  } = pagination(req.query);
  const {
    rows
  } = await pool.query(`SELECT l.claim_id AS "claimId", l.employee_id AS "employeeId", l.amount_minor AS "amountMinor", l.created_at AS "committedAt", r.payment_reference AS "paymentReference", r.paid_at AS "paidAt" FROM ledger_entries l LEFT JOIN reimbursements r ON r.claim_id=l.claim_id ORDER BY l.created_at DESC LIMIT $1 OFFSET $2`, [pageSize, (page - 1) * pageSize]);
  const count = await pool.query("SELECT count(*) FROM ledger_entries");
  res.json({
    items: rows.map(r => ({
      ...r,
      amountMinor: Number(r.amountMinor)
    })),
    page,
    pageSize,
    total: Number(count.rows[0].count)
  });
});
// Record a payment reference after the external reimbursement.
router.post("/reimbursements/:id/settle", async (req, res) => {
  const p = z.object({
    paymentReference: z.string().trim().min(3).max(128)
  }).safeParse(req.body);
  if (!p.success) return res.status(400).json({
    message: "External payment reference required"
  });
  const id = req.params.id;
  const claim = await Claim.findOne({
    claimId: id,
    status: {
      $in: ["APPROVED", "PAID"]
    }
  }).lean();
  if (!claim?.ledgerTxId) return res.status(409).json({
    message: "Claim approval is not yet finalized"
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const {
      rows
    } = await client.query("SELECT entry_id,employee_id,amount_minor FROM ledger_entries WHERE claim_id=$1 FOR UPDATE", [id]);
    if (!rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Committed claim not found"
      });
    }
    const existing = await client.query("SELECT payment_reference FROM reimbursements WHERE claim_id=$1", [id]);
    if (existing.rows.length && existing.rows[0].payment_reference !== p.data.paymentReference) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "Claim already settled with a different reference"
      });
    }
    if (!existing.rows.length) {
      await client.query("INSERT INTO reimbursements(claim_id,ledger_entry_id,payment_reference,recorded_by) VALUES($1,$2,$3,$4)", [id, rows[0].entry_id, p.data.paymentReference, req.user.employeeId]);
      await client.query("INSERT INTO audit_events(id,claim_id,actor,action,detail) VALUES($1,$2,$3,'REIMBURSEMENT_RECORDED',$4)", [randomUUID(), id, req.user.employeeId, JSON.stringify({
        paymentReference: p.data.paymentReference
      })]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505") return res.status(409).json({
      message: "Payment reference already recorded"
    });
    throw e;
  } finally {
    client.release();
  }
  await Claim.updateOne({
    claimId: id,
    status: "APPROVED"
  }, {
    $set: {
      status: "PAID"
    },
    $push: {
      transitions: {
        from: "APPROVED",
        to: "PAID",
        reason: "External payment confirmed by finance",
        actor: req.user.employeeId,
        timestamp: new Date()
      }
    }
  });
  res.json({
    success: true,
    message: "External reimbursement recorded; no funds transferred by FlowClaim"
  });
});
export default router;
