import { createHash, createHmac } from "node:crypto";
import { resolveDeterministicDecision } from "../services/decision/decisionResolver.js";

// These are the states the automatic worker can resume.
const PROCESSING_STATES = [
  "QUEUED",
  "SCREENING",
  "PARSING",
  "POLICY_CHECK",
  "ANOMALY_CHECK",
  "FINANCIAL_CHECK",
];

// Walk nested policy conditions to find receipt fields OCR missed.
function requiresMissingReceiptFact(condition, missingFacts) {
  if (condition.all) return condition.all.some(child => requiresMissingReceiptFact(child, missingFacts));
  if (condition.any) return condition.any.some(child => requiresMissingReceiptFact(child, missingFacts));
  if (condition.not) return requiresMissingReceiptFact(condition.not, missingFacts);
  return missingFacts.includes(condition.field);
}
// Wire the verification services into one BullMQ job handler.
export function createProcessClaimProcessor({
  claimState,
  storage,
  fraudEngine,
  receiptAi,
  policyEngine,
  anomalyEngine,
  ledger,
  auditSecret = process.env.INTERNAL_API_TOKEN,
  auditRate = Number(process.env.AUDIT_RATE || 5)
}) {
  // Pick up a claim from wherever its last run stopped.
  return async function processClaimJob(job) {
    if (
      !policyEngine?.evaluatePolicy ||
      !policyEngine?.validatePolicy ||
      !anomalyEngine?.score ||
      !ledger?.commitClaim ||
      !auditSecret ||
      !Number.isFinite(auditRate) ||
      auditRate < 0 ||
      auditRate > 100
    ) {
      throw new Error("Required verification dependencies or audit configuration missing");
    }
    // Read the latest revision and any manager exception from the API.
    const { claimId } = job.data;
    const claim = await claimState.getProcessingContext(claimId);
    const revision = claim.revision || 0;
    const hasReceiptMismatchOverride = claim.receiptMismatchOverride?.revision === revision;
    // An older job has no work to do after a correction or retry.
    if ((job.data.revision || 0) !== revision) return {
      claimId,
      status: claim.status,
      skipped: true
    };
    let state = claim.status;
    const stages = claim.stageResults || {};
    // Save the result and keep a local copy for the next stage.
    const saveStage = async (stage, result) => {
      await claimState.saveStageResult(claimId, stage, result, revision);
      stages[stage] = result;
    };
    // Write the transition before changing the local state.
    const advanceTo = async (to, reason) => {
      await claimState.transition({
        claimId,
        from: state,
        to,
        revision,
        transitionKey: "claim:" + claimId + ":" + revision + ":" + state + "-" + to,
        reason,
        actor: "SYSTEM"
      });
      state = to;
    };
    // Return the status reached by this run.
    const currentResult = () => ({
      claimId,
      status: state
    });
    if (!PROCESSING_STATES.includes(state) || claim.managerDecision) {
      return { ...currentResult(), skipped: true };
    }

    // A retry starts at the persisted state. Advancing can run the next stage in this job.
    if (state === "QUEUED") await advanceTo("SCREENING");
    if (state === "SCREENING") {
      const receipt = await storage.getObject(claim.receipt.objectKey);
      // Hash the original bytes so identical files share one fingerprint.
      const sha256 = createHash("sha256").update(receipt.bytes).digest("hex");
      // Reserve that fingerprint before looking for visual matches.
      const reservation = await claimState.reserveFingerprint(claimId, sha256, revision);
      if (!reservation.reserved) {
        await saveStage("fraud", {
          verification: {
            verdict: "CONFIRMED_DUPLICATE",
            matchedClaimId: reservation.matchedClaimId
          }
        });
        await advanceTo("POSSIBLE_DUPLICATE", "Exact receipt already reserved");
        return currentResult();
      }
      // Look for similar receipts once the exact match check clears.
      let screen;
      try {
        screen = await fraudEngine.screen({
          claimId,
          ...receipt
        });
      } catch (e) {
        throw new Error("Receipt screening failed: " + e.message);
      }
      // The persistent reservation already checked the exact hash.
      screen.exactDuplicateOf = null;
      await saveStage("fraud", {
        screen
      });
      await advanceTo("PARSING");
    }
    if (state === "PARSING") {
      const receipt = await storage.getObject(claim.receipt.objectKey);
      // Reuse a good extraction if this job is retrying.
      const extraction = stages.extraction?.ok ? stages.extraction : await receiptAi.extract({
        claimId,
        ...receipt
      });
      await saveStage("extraction", extraction);
      // Retry temporary OCR failures and send unreadable receipts back for correction.
      if (!extraction.ok) {
        if (extraction.retryable) throw new Error("Receipt extraction unavailable");
        await advanceTo("NEEDS_CORRECTION", "Receipt extraction invalid");
        return currentResult();
      }
      // A manager exception can cover amount or date. Currency still has to match.
      const data = extraction.data;
      if (
        data.currency !== claim.currency ||
        (!hasReceiptMismatchOverride && (
          data.totalMinor !== claim.claimedAmountMinor ||
          data.transactionDate.slice(0, 10) !== String(claim.expenseDate).slice(0, 10)
        ))
      ) {
        await advanceTo("NEEDS_CORRECTION", "Receipt amount, currency or date differs from claim");
        return currentResult();
      }
      const screen = stages.fraud.screen;
      // Apply the manager clearance only to this claim revision.
      const clearance = claim.duplicateClearance?.revision === revision ? claim.duplicateClearance : null;
      const clearedIds = new Set(clearance?.matchedClaimIds || [clearance?.matchedClaimId].filter(Boolean));
      // Keep checking candidates the manager has yet to clear.
      const candidates = (screen.candidates || []).filter(candidate => !clearedIds.has(candidate.claimId));
      let verification = await fraudEngine.verify({
        claimId,
        screen: {
          ...screen,
          candidates
        },
        extraction: data,
        lookup: claimState
      });
      // Identical receipt details can catch duplicates with different file bytes.
      const semanticReservation = await claimState.reserveSemantic(claimId, revision);
      if (
        !semanticReservation.reserved &&
        !clearedIds.has(semanticReservation.matchedClaimId) &&
        verification.verdict === "NOT_DUPLICATE"
      ) {
        verification = {
          verdict: "NEEDS_REVIEW",
          matchedClaimId: semanticReservation.matchedClaimId,
          reason: "Matching normalized receipt details"
        };
      }
      if (clearance) verification = { ...verification, review: clearance };
      await saveStage("fraud", {
        screen,
        verification
      });
      if (verification.verdict !== "NOT_DUPLICATE") {
        await advanceTo("POSSIBLE_DUPLICATE", verification.verdict);
        return currentResult();
      }
      await advanceTo("POLICY_CHECK");
    }
    if (state === "POLICY_CHECK") {
      const policy = await claimState.getActivePolicy();
      const validation = policyEngine.validatePolicy(policy);
      if (!validation.ok) throw new Error("Invalid active policy");
      // Stop if the active policy needs a field OCR could not read.
      const missingFacts = stages.extraction.data.missingFacts || [];
      if (policy.rules.some(rule => requiresMissingReceiptFact(rule.condition, missingFacts))) {
        await advanceTo("NEEDS_CORRECTION", "Receipt OCR could not verify every field required by policy");
        return currentResult();
      }
      // Give the policy engine the submitted claim and the receipt evidence.
      const result = policyEngine.evaluatePolicy({
        policy,
        allowReceiptAmountMismatch: hasReceiptMismatchOverride,
        facts: {
          claim: {
            category: claim.category,
            claimedAmountMinor: claim.claimedAmountMinor,
            employeeRole: claim.employeeRole,
            businessPurpose: claim.businessPurpose
          },
          receipt: stages.extraction.data,
          now: new Date().toISOString()
        }
      });
      await saveStage("policy", result);
      if (result.outcome === "BLOCKED") {
        await advanceTo("REJECTED", result.violations.map(v => v.code).join(", "));
        return currentResult();
      }
      await advanceTo("ANOMALY_CHECK");
    }
    if (state === "ANOMALY_CHECK") {
      // Compare this claim with approved expenses in the same category.
      const history = await claimState.getApprovedExpenses({
        category: claim.category,
        limit: 100
      });
      const anomaly = anomalyEngine.score({
        history,
        candidate: {
          employeeId: claim.employeeId,
          category: claim.category,
          amountMinor: claim.claimedAmountMinor,
          transactionDate: stages.extraction.data.transactionDate
        },
        now: new Date().toISOString()
      });
      await saveStage("anomaly", anomaly);
      // The keyed hash keeps audit selection stable across retries.
      const audit = stages.audit || {
        selected: createHmac("sha256", auditSecret).update(claimId).digest().readUInt32BE(0) / 4294967296 * 100 < auditRate,
        rate: auditRate
      };
      await saveStage("audit", audit);
      if (stages.policy.outcome === "REVIEW_REQUIRED" || anomaly.flagged || audit.selected || !stages.fraud.screen.dhash) {
        // Record every review signal so the manager can see what triggered it.
        const reviewReasons = [
          stages.policy.outcome,
          anomaly.flagged ? "ANOMALY_FLAGGED" : "",
          audit.selected ? "RANDOM_AUDIT" : "",
          !stages.fraud.screen.dhash ? "NO_VISUAL_HASH" : "",
        ];
        await advanceTo("NEEDS_REVIEW", reviewReasons.filter(Boolean).join(", "));
        return currentResult();
      }
      await advanceTo("FINANCIAL_CHECK");
    }
    // Check the saved evidence again before touching the budget.
    if (state === "FINANCIAL_CHECK") {
      if (
        !stages.extraction?.ok ||
        stages.fraud?.verification?.verdict !== "NOT_DUPLICATE" ||
        stages.policy?.outcome !== "PASS" ||
        !stages.anomaly ||
        stages.anomaly.flagged ||
        stages.audit?.selected !== false
      ) {
        throw new Error("Financial stage lacks verified evidence");
      }
      // Use the same commitment key if a worker retries this claim.
      const financial = await ledger.commitClaim({
        claimId,
        employeeId: claim.employeeId,
        amountMinor: claim.claimedAmountMinor,
        currency: claim.currency,
        category: claim.category,
        period: String(claim.expenseDate).slice(0, 7),
        idempotencyKey: "claim:" + claimId + ":commit",
        policyVersion: {
          policyId: stages.policy.policyId,
          version: stages.policy.policyVersion
        }
      });
      await saveStage("financial", financial);
      // Translate the ledger result into the final claim decision.
      const decision = resolveDeterministicDecision({
        extraction: stages.extraction,
        verification: stages.fraud.verification,
        policy: stages.policy,
        anomaly: stages.anomaly,
        financial
      });
      await saveStage("decision", decision);
      if (!["APPROVED", "REJECTED"].includes(decision.outcome)) throw new Error("Unknown financial result");
      try {
        await saveStage("summary", await receiptAi.summarize({
          claimId,
          decision,
          violations: stages.policy.violations,
          anomaly: stages.anomaly
        }));
      } catch {
        // The optional summary can fail after the financial decision has been saved.
      }
      await advanceTo(decision.outcome, decision.reasonCodes.join(", "));
    }
    return currentResult();
  };
}
