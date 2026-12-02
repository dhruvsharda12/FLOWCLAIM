import { Router } from "express";
import { timingSafeEqual, createHash } from "node:crypto";
import { normalizeMerchant } from "../../../packages/fraud-engine/src/index.js";
import Claim from "../modules/claims/claim.model.js";
import { getReceipt } from "../integrations/s3/storage.js";
import { getActivePolicy } from "../modules/policies/policy.service.js";
import pool from "../config/postgresql.js";
const router = Router();
// Worker requests use a dedicated bearer token.
router.use((req, res, next) => {
  const expected = process.env.INTERNAL_API_TOKEN;
  const supplied = req.get("authorization") || "";
  if (!expected || expected.length < 32) return res.status(503).json({
    message: "Internal service not configured"
  });
  const a = Buffer.from(supplied),
    b = Buffer.from("Bearer " + expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({
    message: "Unauthorized"
  });
  next();
});
// These are the state changes the worker API accepts.
const allowedTransitions = {
  QUEUED: ["SCREENING"],
  SCREENING: ["PARSING", "POSSIBLE_DUPLICATE"],
  PARSING: ["POLICY_CHECK", "NEEDS_CORRECTION", "POSSIBLE_DUPLICATE"],
  POLICY_CHECK: ["ANOMALY_CHECK", "REJECTED", "NEEDS_CORRECTION"],
  ANOMALY_CHECK: ["FINANCIAL_CHECK", "NEEDS_REVIEW"],
  NEEDS_REVIEW: ["FINANCIAL_CHECK", "REJECTED"],
  POSSIBLE_DUPLICATE: ["REJECTED", "QUEUED"],
  FINANCIAL_CHECK: ["APPROVED", "REJECTED"]
};
const stages = new Set(["fraud", "extraction", "policy", "anomaly", "audit", "financial", "decision", "summary"]);
// Send the current revision and saved evidence to the worker.
router.get("/claims/:id/context", async (req, res) => {
  const claim = await Claim.findOne({
    claimId: req.params.id
  }).lean();
  if (!claim) return res.status(404).json({
    message: "Claim not found"
  });
  return res.json({
    claimId: claim.claimId,
    status: claim.status,
    revision: claim.revision || 0,
    employeeId: claim.employeeId,
    employeeRole: "employee",
    category: claim.category,
    claimedAmountMinor: claim.amountMinor,
    currency: claim.currency,
    businessPurpose: claim.description,
    expenseDate: claim.expenseDate,
    receipt: {
      objectKey: claim.receiptKey
    },
    stageResults: claim.stageResults || {},
    managerDecision: claim.managerDecision,
    duplicateClearance: claim.duplicateClearance,
    receiptMismatchOverride: claim.receiptMismatchOverride
  });
});
// Send the private receipt bytes to the worker for verification.
router.get("/receipts/:key", async (req, res) => {
  const receipt = await getReceipt(req.params.key);
  if (!receipt) return res.status(404).json({
    message: "Receipt not found"
  });
  res.set("Cache-Control", "no-store");
  res.type(receipt.contentType).send(Buffer.from(receipt.bytes));
});
// Reserve the exact file hash for this revision.
router.post("/claims/:id/reserve-fingerprint", async (req, res) => {
  const {
    sha256,
    revision
  } = req.body;
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) return res.status(400).json({
    message: "Invalid fingerprint"
  });
  try {
    const claim = await Claim.findOneAndUpdate({
      claimId: req.params.id,
      status: "SCREENING",
      revision,
      $or: [{
        exactHash: {
          $exists: false
        }
      }, {
        exactHash: sha256
      }]
    }, {
      $set: {
        exactHash: sha256
      }
    }, {
      new: true
    });
    if (!claim) return res.status(409).json({
      message: "Invalid reservation state"
    });
    return res.json({
      reserved: true
    });
  } catch (e) {
    if (e.code !== 11000) throw e;
    const prior = await Claim.findOne({
      exactHash: sha256
    }).select("claimId").lean();
    return res.json({
      reserved: false,
      matchedClaimId: prior?.claimId || null
    });
  }
});
// Reserve a second fingerprint built from the extracted receipt details.
router.post("/claims/:id/reserve-semantic", async (req, res) => {
  const claim = await Claim.findOne({
    claimId: req.params.id,
    revision: req.body.revision,
    status: "PARSING"
  }).lean();
  const data = claim?.stageResults?.extraction?.data;
  if (!data) return res.status(409).json({
    message: "Validated extraction required"
  });
  const merchant = normalizeMerchant(data.merchant);
  if (!merchant) return res.status(400).json({
    message: "Merchant identity unavailable"
  });
  // Normalize the merchant before combining it with the date, currency and amount.
  const key = createHash("sha256").update(JSON.stringify([merchant, data.transactionDate, data.currency, data.totalMinor])).digest("hex");
  try {
    const reserved = await Claim.findOneAndUpdate({
      claimId: claim.claimId,
      status: "PARSING",
      revision: claim.revision
    }, {
      $set: {
        semanticKey: key
      }
    }, {
      new: true
    });
    if (!reserved) return res.status(409).json({
      message: "Claim changed"
    });
    return res.json({
      reserved: true
    });
  } catch (e) {
    if (e.code !== 11000) throw e;
    const prior = await Claim.findOne({
      semanticKey: key
    }).select("claimId").lean();
    return res.json({
      reserved: false,
      matchedClaimId: prior?.claimId || null
    });
  }
});
// Apply a legal transition once, even if a job retries.
router.post("/claims/:id/transitions", async (req, res) => {
  const {
    from,
    to,
    transitionKey,
    reason,
    actor = "SYSTEM",
    revision
  } = req.body;
  if (!allowedTransitions[from]?.includes(to) || typeof transitionKey !== "string" || transitionKey.length > 250) return res.status(400).json({
    message: "Illegal transition"
  });
  const filter = {
    claimId: req.params.id,
    status: from,
    ...(revision === undefined ? {} : {
      revision
    }),
    "transitions.transitionKey": {
      $ne: transitionKey
    }
  };
  const set = {
    status: to
  };
  // Require the matching ledger entry before recording approval.
  if (to === "APPROVED") {
    const claim = await Claim.findOne({
      claimId: req.params.id
    }).lean();
    if (!claim) return res.sendStatus(404);
    const {
      rows
    } = await pool.query("SELECT entry_id FROM ledger_entries WHERE claim_id=$1 AND employee_id=$2 AND amount_minor=$3 AND idempotency_key=$4", [claim.claimId, claim.employeeId, claim.amountMinor, "claim:" + claim.claimId + ":commit"]);
    if (!rows.length) return res.status(409).json({
      message: "No committed ledger entry"
    });
    set.ledgerTxId = rows[0].entry_id;
  }
  const updated = await Claim.findOneAndUpdate(filter, {
    $set: set,
    $push: {
      transitions: {
        from,
        to,
        transitionKey,
        reason,
        actor,
        timestamp: new Date()
      }
    }
  }, {
    new: true,
    runValidators: true
  });
  if (updated) return res.json({
    status: updated.status
  });
  const current = await Claim.findOne({
    claimId: req.params.id,
    "transitions.transitionKey": transitionKey
  }).lean();
  if (current?.status === to) return res.json({
    status: to
  });
  return res.status(409).json({
    message: "Claim changed or transition already superseded"
  });
});
// Save one stage result against the worker’s claim revision.
router.put("/claims/:id/stages/:stage", async (req, res) => {
  if (!stages.has(req.params.stage)) return res.status(400).json({
    message: "Unknown stage"
  });
  const revision = req.query.revision === undefined ? undefined : Number(req.query.revision);
  const result = await Claim.updateOne({
    claimId: req.params.id,
    ...(revision === undefined ? {} : {
      revision
    }),
    status: {
      $nin: ["DRAFT", "PAID", "REJECTED", "APPROVED"]
    }
  }, {
    $set: {
      ["stageResults." + req.params.stage]: req.body
    }
  });
  if (!result.matchedCount) return res.status(409).json({
    message: "Claim unavailable for stage updates"
  });
  return res.json({
    success: true
  });
});
// Keep recent job failures with the claim for troubleshooting.
router.post("/claims/:id/failures", async (req, res) => {
  const {
    stage,
    code,
    message,
    attempt
  } = req.body;
  const failure = {
    stage,
    code,
    message: String(message || "").slice(0, 500),
    attempt,
    timestamp: new Date()
  };
  await Claim.updateOne({
    claimId: req.params.id
  }, {
    $push: {
      failures: {
        $each: [failure],
        $slice: -30
      }
    }
  });
  return res.json({
    success: true
  });
});
// Expose a verified extraction for duplicate comparison.
router.get("/claims/:id/extraction", async (req, res) => {
  const claim = await Claim.findOne({
    claimId: req.params.id
  }).lean();
  if (!claim?.stageResults?.extraction?.ok) return res.sendStatus(404);
  return res.json(claim.stageResults.extraction.data);
});
router.get("/policies/active", async (_req, res) => res.json(await getActivePolicy()));
// Supply committed expenses as the baseline for anomaly scoring.
router.get("/history/approved", async (req, res) => {
  const filter = {
    status: {
      $in: ["APPROVED", "PAID"]
    },
    ledgerTxId: {
      $type: "string"
    }
  };
  if (typeof req.query.category === "string" && req.query.category) filter.category = req.query.category;
  const claims = await Claim.find(filter).sort({
    createdAt: -1
  }).limit(Math.min(100, Math.max(1, Number(req.query.limit) || 100))).lean();
  return res.json(claims.filter(claim => claim.stageResults?.extraction?.ok).map(claim => ({
    expenseId: claim.claimId,
    claimId: claim.claimId,
    employeeId: claim.employeeId,
    category: claim.category,
    amountMinor: claim.amountMinor,
    transactionDate: claim.stageResults.extraction.data.transactionDate
  })));
});
// Find old financial checks that reconciliation should revisit.
router.get("/claims", async (req, res) => {
  const claims = await Claim.find({
    status: "FINANCIAL_CHECK",
    updatedAt: {
      $lt: new Date(req.query.updatedBefore || Date.now())
    }
  }).select("claimId").limit(500).lean();
  return res.json({
    claimIds: claims.map(claim => claim.claimId)
  });
});
export default router;
