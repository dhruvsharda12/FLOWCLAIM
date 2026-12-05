import { randomUUID } from "node:crypto";
import { Router } from "express";
import { buildUserListQuery } from "./user-list.js";
import { z } from "zod";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import Claim from "../claims/claim.model.js";
import { getClaimQueue, enqueueClaim, enqueueManagerApproval } from "../../integrations/bullmq/queue.js";
import { checkDatabaseHealth } from "../../controllers/healthController.js";
import { getActivePolicy, publishPolicy } from "../policies/policy.service.js";
const router = Router();
router.use(auth, role("admin"));
const columns = "id, full_name AS name, email, employee_id AS \"employeeId\", department, role, is_active AS active, manager_employee_id AS \"managerId\"";
// Search and filter all staff accounts, including inactive registrations.
router.get("/users", async (req, res) => {
  const query = buildUserListQuery(req.query);
  res.set("Cache-Control", "private, no-store");
  const [list, count] = await Promise.all([
    pool.query("SELECT " + columns + " FROM users" + query.where + " ORDER BY id DESC LIMIT $" + (query.params.length+1) + " OFFSET $" + (query.params.length+2), [...query.params,query.pageSize,(query.page-1)*query.pageSize]),
    pool.query("SELECT count(*) FROM users" + query.where,query.params)
  ]);
  res.json({items:list.rows,page:query.page,pageSize:query.pageSize,total:Number(count.rows[0].count)});
});
// Update account access, role or manager assignment.
router.patch("/users/:id", async (req, res) => {
  const p = z.object({
    role: z.enum(["employee", "manager", "finance_manager", "admin"]).optional(),
    active: z.boolean().optional(),
    managerId: z.string().trim().min(1).max(64).nullable().optional()
  }).strict().refine(v => Object.keys(v).length > 0).safeParse(req.body);
  if (!p.success) return res.status(400).json({
    message: "Invalid user update"
  });
  if (String(req.user.id) === req.params.id) return res.status(409).json({
    message: "Cannot edit your own account"
  });
  if (p.data.managerId !== undefined && p.data.managerId !== null) {
    const m = await pool.query("SELECT 1 FROM users WHERE employee_id=$1 AND role='manager' AND is_active=true", [p.data.managerId]);
    if (!m.rowCount || p.data.managerId === req.user.employeeId) return res.status(400).json({
      message: "Select a different active manager"
    });
  }
  const target = await pool.query("SELECT employee_id FROM users WHERE id=$1", [req.params.id]);
  if (!target.rowCount) return res.status(404).json({
    message: "User not found"
  });
  if (p.data.managerId === target.rows[0].employee_id) return res.status(400).json({
    message: "A user cannot manage their own claims"
  });
  const mapping = {
    role: "role",
    active: "is_active",
    managerId: "manager_employee_id"
  };
  const entries = Object.entries(p.data);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const {
      rows
    } = await client.query("UPDATE users SET " + entries.map(([k], i) => mapping[k] + "=$" + (i + 2)).join(",") + ",updated_at=NOW() WHERE id=$1 RETURNING " + columns, [req.params.id, ...entries.map(([, v]) => v)]);
    if (!rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "User not found"
      });
    }
    await client.query("INSERT INTO audit_events(id,actor,action,detail) VALUES($1,$2,'USER_UPDATED',$3)", [randomUUID(), req.user.employeeId, JSON.stringify({
      userId: req.params.id,
      changes: p.data
    })]);
    await client.query("COMMIT");
    res.json(rows[0]);
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
// Gather queue and budget status for the processing tab.
router.get("/stats/processing", async (req, res) => {
  const counts = await Claim.aggregate([{
    $group: {
      _id: "$status",
      count: {
        $sum: 1
      }
    }
  }]);
  const claimQueue = getClaimQueue();
  const budgetPeriod = new Date().toISOString().slice(0, 7);
  const [queue, workers, budgets] = await Promise.all([claimQueue.getJobCounts("waiting", "active", "delayed", "failed", "completed"), claimQueue.getWorkersCount().catch(() => null), pool.query("SELECT count(*)::int AS count FROM budgets WHERE period=$1", [budgetPeriod])]);
  const failures = await Claim.find({
    "failures.0": {
      $exists: true
    }
  }).select("claimId status failures").sort({
    updatedAt: -1
  }).limit(20).lean();
  res.json({
    queue,
    workers,
    budgetPeriod,
    budgetCount: budgets.rows[0].count,
    claimsByStatus: Object.fromEntries(counts.map(c => [c._id, c.count])),
    failures
  });
});
// Requeue an eligible claim from the admin workspace.
router.post("/claims/:id/retry", async (req, res) => {
  const c = await Claim.findOne({
    claimId: req.params.id,
    status: {
      $in: ["QUEUED", "SCREENING", "PARSING", "POLICY_CHECK", "ANOMALY_CHECK", "FINANCIAL_CHECK", "NEEDS_REVIEW", "POSSIBLE_DUPLICATE"]
    }
  }).lean();
  if (!c || ["NEEDS_REVIEW", "POSSIBLE_DUPLICATE"].includes(c.status) && !c.managerDecision) return res.status(409).json({
    message: "Claim cannot be retried"
  });
  const job = await getClaimQueue().getJob(c.managerDecision ? "manager-" + c.claimId : "verify-" + c.claimId + "-" + (c.revision || 0));
  if (job) {
    if ((await job.getState()) !== "failed") return res.status(409).json({
      message: "Only failed jobs can be retried"
    });
    await job.retry();
  } else if (c.managerDecision) await enqueueManagerApproval({
    claimId: c.claimId,
    managerId: c.managerDecision.actor,
    action: c.managerDecision.action,
    reason: c.managerDecision.reason
  }); else await enqueueClaim(c.claimId, c.revision || 0);
  res.status(202).json({
    claimId: c.claimId,
    status: c.status
  });
});
router.get("/policies/active", async (_req, res) => res.json(await getActivePolicy()));
// Validate and publish a new policy version.
router.post("/policies", async (req, res) => {
  if (typeof req.body?.name !== "string" || !Array.isArray(req.body.rules) || req.body.rules.length > 100) return res.status(400).json({
    message: "Invalid policy document"
  });
  const result = await publishPolicy(req.body, req.user.employeeId);
  if (!result.ok) return res.status(400).json({
    message: "Invalid policy",
    errors: result.errors.map(e => e.message)
  });
  res.status(201).json(result.policy);
});
router.get("/health", checkDatabaseHealth);
export default router;
