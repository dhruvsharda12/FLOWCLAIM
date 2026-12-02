import { randomUUID } from "node:crypto";
import Claim from "./claim.model.js";
import { createClaimSchema } from "./claim.validator.js";
import { findOwnedReceipt } from "../../integrations/s3/storage.js";
import { enqueueClaim } from "../../integrations/bullmq/queue.js";
import pool from "../../config/postgresql.js";
// Only budget rejections without a commitment or manager decision can be retried here.
const budgetRejection = {
  status: "REJECTED",
  ledgerTxId: null,
  managerDecision: {
    $exists: false
  },
  "stageResults.financial.status": {
    $in: ["NO_BUDGET", "INSUFFICIENT_BUDGET"]
  }
};
// Validate the employee’s details and save a draft.
export async function createClaim(req, res) {
  if (req.user.role !== "employee") return res.status(403).json({
    message: "Employee role required"
  });
  const parsed = createClaimSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({
    message: "Invalid claim",
    errors: parsed.error.issues.map(i => i.message)
  });
  // Check that the receipt belongs to the employee before attaching it.
  const data = parsed.data;
  if (!(await findOwnedReceipt(data.receiptKey, req.user.employeeId))) return res.status(404).json({
    message: "Receipt not found"
  });
  // Store the amount in paise so ledger math uses whole numbers.
  const claim = await Claim.create({
    ...data,
    claimId: randomUUID(),
    employeeId: req.user.employeeId,
    amountMinor: Math.round(data.amount * 100),
    status: "DRAFT"
  });
  return res.status(201).json({
    success: true,
    claim
  });
}
// List the signed-in employee’s claims, newest first.
export async function getMyClaims(req, res) {
  return res.json({
    success: true,
    claims: await Claim.find({
      employeeId: req.user.employeeId
    }).sort({
      createdAt: -1
    }).lean()
  });
}
// Look up one claim within the employee’s own records.
export async function getClaimById(req, res) {
  const claim = await Claim.findOne({
    claimId: req.params.id,
    employeeId: req.user.employeeId
  }).lean();
  if (!claim) return res.status(404).json({
    message: "Claim not found"
  });
  return res.json({
    success: true,
    claim
  });
}
// Move a draft into the verification queue.
export async function submitClaim(req, res) {
  if (req.user.role !== "employee") return res.status(403).json({
    message: "Employee role required"
  });
  const filter = {
    claimId: req.params.id,
    employeeId: req.user.employeeId
  };
  let claim = await Claim.findOneAndUpdate({
    ...filter,
    status: "DRAFT"
  }, {
    $set: {
      status: "QUEUED"
    },
    $push: {
      transitions: {
        from: "DRAFT",
        to: "QUEUED",
        actor: req.user.employeeId,
        timestamp: new Date()
      }
    }
  }, {
    new: true
  });
  if (!claim) claim = await Claim.findOne({
    ...filter,
    status: "QUEUED"
  });
  if (!claim) {
    // A budget rejection can be retried after finance adds enough funds.
    const rejected = await Claim.findOne({
      ...filter,
      ...budgetRejection
    }).lean();
    if (rejected) {
      // Look up the budget for the month the expense occurred.
      const period = rejected.expenseDate.toISOString().slice(0, 7);
      const {
        rows
      } = await pool.query(`SELECT limit_minor-spent_minor AS remaining FROM budgets
        WHERE employee_id=$1 AND period=$2`, [rejected.employeeId, period]);
      if (!rows.length || Number(rows[0].remaining) < rejected.amountMinor) {
        return res.status(409).json({
          message: `A sufficient budget for expense month ${period} is required before retrying.`
        });
      }
      // Start a new revision and carry across any exceptions from this one.
      const revision = rejected.revision || 0;
      const clearance = rejected.duplicateClearance;
      const override = rejected.receiptMismatchOverride;
      claim = await Claim.findOneAndUpdate({
        ...filter,
        ...budgetRejection,
        revision: rejected.revision === undefined ? {
          $exists: false
        } : revision
      }, {
        $set: {
          status: "QUEUED",
          stageResults: {},
          ...(clearance?.revision === revision ? {
            duplicateClearance: {
              ...clearance,
              revision: revision + 1
            }
          } : {}),
          ...(override?.revision === revision ? {
            receiptMismatchOverride: {
              ...override,
              revision: revision + 1
            }
          } : {})
        },
        $inc: {
          revision: 1
        },
        $push: {
          transitions: {
            from: "REJECTED",
            to: "QUEUED",
            actor: req.user.employeeId,
            timestamp: new Date(),
            reason: "Employee retried after budget allocation"
          }
        }
      }, {
        returnDocument: "after"
      });
      if (!claim) claim = await Claim.findOne({
        ...filter,
        status: "QUEUED"
      });
    }
  }
  if (!claim) return res.status(409).json({
    message: "Claim does not exist or cannot be submitted"
  });
  try {
    // Queue the revision we just saved. Repeating the request can recover a failed enqueue.
    await enqueueClaim(claim.claimId, claim.revision || 0);
  } catch {
    return res.status(503).json({
      message: "Claim saved; queue unavailable. Retry submission.",
      claimId: claim.claimId
    });
  }
  return res.status(202).json({
    success: true,
    message: "Queued for verification",
    claim
  });
}
// Save the corrected details as a new draft revision.
export async function correctClaim(req, res) {
  if (req.user.role !== "employee") return res.status(403).json({
    message: "Employee role required"
  });
  const parsedCorrection = createClaimSchema.safeParse(req.body);
  if (!parsedCorrection.success) return res.status(400).json({
    message: "Invalid correction",
    errors: parsedCorrection.error.issues.map(x => x.message)
  });
  if (!(await findOwnedReceipt(parsedCorrection.data.receiptKey, req.user.employeeId))) return res.status(404).json({
    message: "Receipt not found"
  });
  // Only claims awaiting correction and without a ledger entry can change.
  const existing = await Claim.findOne({
    claimId: req.params.id,
    employeeId: req.user.employeeId,
    status: "NEEDS_CORRECTION",
    ledgerTxId: null
  }).lean();
  if (!existing) return res.status(409).json({
    message: "Claim not eligible for correction"
  });
  // Clear verification results so the next submission checks the new details.
  const update = {
    $set: {
      ...parsedCorrection.data,
      amountMinor: Math.round(parsedCorrection.data.amount * 100),
      status: "DRAFT",
      stageResults: {},
      policyViolations: []
    },
    $inc: {
      revision: 1
    },
    $push: {
      transitions: {
        from: "NEEDS_CORRECTION",
        to: "DRAFT",
        actor: req.user.employeeId,
        timestamp: new Date(),
        reason: "Employee corrected claim"
      }
    }
  };
  update.$unset = {
    semanticKey: 1,
    duplicateClearance: 1,
    receiptMismatchOverride: 1
  };
  // Release the exact fingerprint only when the receipt changes.
  if (existing.receiptKey !== parsedCorrection.data.receiptKey) update.$unset.exactHash = 1;
  // Include the old revision in the update in case another request changed it.
  const claim = await Claim.findOneAndUpdate({
    claimId: existing.claimId,
    status: "NEEDS_CORRECTION",
    employeeId: req.user.employeeId,
    revision: existing.revision ?? {
      $exists: false
    }
  }, update, {
    new: true,
    runValidators: true
  });
  if (!claim) return res.status(409).json({
    message: "Claim changed"
  });
  return res.json({
    success: true,
    claim
  });
}
