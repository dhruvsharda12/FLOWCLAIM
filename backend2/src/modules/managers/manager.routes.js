import { Router } from "express";
import { managerClaimFilter } from "./claim-scope.js";
import { z } from "zod";
import Claim from "../claims/claim.model.js";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import { enqueueManagerApproval, enqueueClaim } from "../../integrations/bullmq/queue.js";
import { createRateLimiter } from "../../middleware/rateLimiter.js";
import { MODEL_VERSION, normalizeClaim, reference, runNative, runSuite, runCompatibilitySuite, compareCompatibility, getModelStatus } from "./premise-model.js";
const modelLimit=createRateLimiter({windowMs:60000,max:6,keyPrefix:"rl:premise-model",message:"Model test limit reached; retry in one minute."});
const router = Router();
router.use(auth, role("manager"));
// Only active employees assigned to this manager enter their queue.
async function getAssignedEmployeeIds(managerId) {
  const {
    rows
  } = await pool.query("SELECT employee_id FROM users WHERE manager_employee_id=$1 AND is_active=true AND role='employee'", [managerId]);
  return rows.map(r => r.employee_id);
}
// Read-only model validation. No model result can mutate a claim, override policy, or commit a budget.
router.get("/model/claims", async (req,res)=>{
  const ids=await getAssignedEmployeeIds(req.user.employeeId);
  const claims=await Claim.find(managerClaimFilter(ids,"all")).select("claimId employeeId category status amountMinor updatedAt").sort({updatedAt:-1}).limit(100).lean();
  res.json({claims,assignedEmployeeCount:ids.length});
});
router.get("/model/status", (_req,res)=>res.json(getModelStatus()));
router.post("/model/test",modelLimit,async (_req,res)=>{
  if(process.env.PREMISE_NATIVE_ENABLED!=="1")return res.json(runCompatibilitySuite());
  try { res.json(await runSuite()); }
  catch(e){console.warn("Native Premise suite failed:",e.code||e.message);res.status(503).json({message:"Native Premise execution unavailable or busy. No simulated result was returned.",modelVersion:MODEL_VERSION});}
});
router.post("/model/claims/:id",modelLimit,async (req,res)=>{
  const ids=await getAssignedEmployeeIds(req.user.employeeId);
  const claim=await Claim.findOne({...managerClaimFilter(ids,"all"),claimId:req.params.id}).select("claimId status revision stageResults").lean();
  if(!claim)return res.status(404).json({message:"Assigned claim not found"});
  const facts=normalizeClaim(claim);
  if(process.env.PREMISE_NATIVE_ENABLED!=="1")return res.json({claimId:claim.claimId,status:claim.status,revision:claim.revision||0,...compareCompatibility(facts),checkedAt:new Date().toISOString()});
  try {
    const [native]=await runNative([facts]), expected=reference(facts);
    res.json({claimId:claim.claimId,status:claim.status,revision:claim.revision||0,modelVersion:MODEL_VERSION,engine:"PREMISE_NATIVE",nativeExecuted:true,mode:"READ_ONLY_SHADOW",facts,native,reference:expected,match:native===expected,checkedAt:new Date().toISOString()});
  }catch(e){console.warn("Native Premise claim check failed:",e.code||e.message);res.status(503).json({message:"Native Premise execution unavailable or busy. No simulated result was returned."});}
});
// List claims that need attention from this manager.
router.get("/claims", async (req, res) => {
  const ids = await getAssignedEmployeeIds(req.user.employeeId);
  const scope = req.query.scope === "all" ? "all" : "review";
  res.set("Cache-Control", "private, no-store");
  const claims = await Claim.find(managerClaimFilter(ids,scope)).sort({
    updatedAt: -1
  }).limit(200).lean();
  res.json({claims,scope,assignedEmployeeCount:ids.length,limit:200});
});
// Record the manager’s decision before handing it to the worker.
router.post("/claims/:id/decision", async (req, res) => {
  const parsedDecision = z.object({
    action: z.enum(["APPROVE", "REJECT", "CLEAR_DUPLICATE", "APPROVE_RECEIPT_MISMATCH"]),
    reason: z.string().trim().min(5).max(1000)
  }).safeParse(req.body);
  if (!parsedDecision.success) return res.status(400).json({
    message: "Decision and reason (5–1000 characters) required"
  });
  const assigned = await getAssignedEmployeeIds(req.user.employeeId);
  // The exception covers amount or date when the receipt is readable and currency matches.
  if (parsedDecision.data.action === "APPROVE_RECEIPT_MISMATCH") {
    const filter = {
      claimId: req.params.id,
      employeeId: {
        $in: assigned
      },
      status: "NEEDS_CORRECTION",
      ledgerTxId: null
    };
    const claim = await Claim.findOne(filter).lean();
    const extraction = claim?.stageResults?.extraction;
    if (claim?.transitions?.at(-1)?.reason !== "Receipt amount, currency or date differs from claim" || !extraction?.ok || extraction.data?.currency !== claim.currency || !claim.stageResults?.fraud?.screen) return res.status(409).json({
      message: "Emergency approval requires a readable receipt with a matching currency and an amount or date discrepancy."
    });
    // Tie the exception to the next revision and resume at parsing.
    const revision = claim.revision || 0;
    const override = {
      actor: req.user.employeeId,
      reason: parsedDecision.data.reason,
      at: new Date(),
      revision: revision + 1
    };
    const clearance = claim.duplicateClearance;
    const updated = await Claim.findOneAndUpdate({
      ...filter,
      revision: claim.revision ?? {
        $exists: false
      }
    }, {
      $set: {
        status: "PARSING",
        receiptMismatchOverride: override,
        ...(clearance?.revision === revision ? {
          duplicateClearance: {
            ...clearance,
            revision: revision + 1
          }
        } : {})
      },
      $inc: {
        revision: 1
      },
      $push: {
        transitions: {
          from: "NEEDS_CORRECTION",
          to: "PARSING",
          actor: override.actor,
          timestamp: override.at,
          reason: "Emergency receipt mismatch approval: " + override.reason
        }
      }
    }, {
      returnDocument: "after"
    });
    if (!updated) return res.status(409).json({
      message: "Claim changed"
    });
    try {
      await enqueueClaim(updated.claimId, updated.revision);
    } catch {
      return res.status(503).json({
        message: "Emergency approval saved; queue recovery will resume verification."
      });
    }
    return res.status(202).json({
      message: "Emergency approval recorded; verification resumed",
      claim: updated
    });
  }
  // Clear a suspected match and let verification check the remaining candidates.
  if (parsedDecision.data.action === "CLEAR_DUPLICATE") {
    const claim = await Claim.findOne({
      claimId: req.params.id,
      employeeId: {
        $in: assigned
      },
      status: "POSSIBLE_DUPLICATE",
      "stageResults.fraud.verification.verdict": "NEEDS_REVIEW",
      managerDecision: {
        $exists: false
      }
    }).lean();
    if (!claim) return res.status(409).json({
      message: "Only suspected duplicates may be cleared"
    });
    const matchedClaimId = claim.stageResults.fraud.verification.matchedClaimId;
    if (!matchedClaimId) return res.status(409).json({
      message: "No matching claim is available to clear"
    });
    // Keep the matches this manager already cleared for the current revision.
    const prior = claim.duplicateClearance?.revision === (claim.revision || 0) ? claim.duplicateClearance : null;
    const matchedClaimIds = [...new Set([...(prior?.matchedClaimIds || [prior?.matchedClaimId].filter(Boolean)), matchedClaimId])];
    const clearance = {
      actor: req.user.employeeId,
      reason: parsedDecision.data.reason,
      at: new Date(),
      revision: (claim.revision || 0) + 1,
      matchedClaimId,
      matchedClaimIds
    };
    const override = claim.receiptMismatchOverride;
    const updated = await Claim.findOneAndUpdate({
      claimId: claim.claimId,
      status: "POSSIBLE_DUPLICATE",
      revision: claim.revision,
      managerDecision: {
        $exists: false
      }
    }, {
      $set: {
        status: "QUEUED",
        stageResults: {},
        duplicateClearance: clearance,
        ...(override?.revision === (claim.revision || 0) ? {
          receiptMismatchOverride: {
            ...override,
            revision: clearance.revision
          }
        } : {})
      },
      $inc: {
        revision: 1
      },
      $push: {
        transitions: {
          from: "POSSIBLE_DUPLICATE",
          to: "QUEUED",
          reason: parsedDecision.data.reason,
          actor: req.user.employeeId,
          timestamp: new Date()
        }
      }
    }, {
      new: true
    });
    if (!updated) return res.status(409).json({
      message: "Claim changed"
    });
    try {
      await enqueueClaim(updated.claimId, updated.revision);
    } catch {
      return res.status(503).json({
        message: "Clearance saved; queue recovery will dispatch it"
      });
    }
    return res.status(202).json({
      message: "Duplicate suspicion cleared; verification restarted",
      claim: updated
    });
  }
  const filter = {
    claimId: req.params.id,
    employeeId: {
      $in: assigned
    },
    status: {
      $in: parsedDecision.data.action === "APPROVE" ? ["NEEDS_REVIEW"] : ["NEEDS_REVIEW", "POSSIBLE_DUPLICATE"]
    }
  };
  // Store the actor and reason so the worker can verify the queued decision.
  const decision = {
    ...parsedDecision.data,
    actor: req.user.employeeId,
    at: new Date()
  };
  let claim = await Claim.findOneAndUpdate({
    ...filter,
    managerDecision: {
      $exists: false
    }
  }, {
    $set: {
      managerDecision: decision
    }
  }, {
    new: true
  });
  if (!claim) claim = await Claim.findOne({
    ...filter,
    "managerDecision.actor": decision.actor,
    "managerDecision.action": decision.action,
    "managerDecision.reason": decision.reason
  });
  if (!claim) return res.status(409).json({
    message: "Claim unavailable, already decided, or cannot be approved"
  });
  try {
    await enqueueManagerApproval({
      claimId: claim.claimId,
      managerId: decision.actor,
      action: decision.action,
      reason: decision.reason
    });
  } catch {
    return res.status(503).json({
      message: "Decision saved; retry the same request to dispatch"
    });
  }
  return res.status(202).json({
    message: "Review decision queued",
    claim: claim
  });
});
export default router;
