import { resolveDeterministicDecision } from "../services/decision/decisionResolver.js";

// Handle review decisions that the API has already recorded.
export function createCommitManagerApprovalProcessor({
  claimState,
  ledger
}) {
  // Load the claim and check that the queued decision still applies.
  return async job => {
    const { claimId, managerId, action, reason } = job.data;
    const claim = await claimState.getProcessingContext(claimId);
    // A replay can return immediately if the decision already took effect.
    if (["APPROVED", "REJECTED"].includes(claim.status)) return {
      claimId,
      status: claim.status
    };
    // Make sure the job matches the manager decision saved on the claim.
    const recordedDecision = claim.managerDecision;
    if (!recordedDecision || recordedDecision.actor !== managerId || recordedDecision.action !== action) {
      throw new Error("Missing persisted manager authorization");
    }
    if (!["NEEDS_REVIEW", "POSSIBLE_DUPLICATE", "FINANCIAL_CHECK"].includes(claim.status)) throw new Error("Invalid review state");
    let state = claim.status;
    // Record each transition under the manager who made the decision.
    const advanceTo = async (to, reason) => {
      await claimState.transition({
        claimId,
        from: state,
        to,
        transitionKey: "claim:" + claimId + ":manager:" + state + "-" + to,
        actor: managerId,
        reason
      });
      state = to;
    };
    // Rejection needs no ledger entry.
    if (action === "REJECT") {
      if (state === "FINANCIAL_CHECK") throw new Error("Cannot reject during commitment");
      await advanceTo("REJECTED", reason);
      return {
        claimId,
        status: state
      };
    }
    // Manager approval still needs the required receipt and policy evidence.
    const stages = claim.stageResults || {};
    if (
      action !== "APPROVE" ||
      !stages.extraction?.ok ||
      stages.fraud?.verification?.verdict !== "NOT_DUPLICATE" ||
      !["PASS", "REVIEW_REQUIRED"].includes(stages.policy?.outcome) ||
      !stages.anomaly ||
      !stages.audit
    ) {
      throw new Error("Hard verification requirements not met");
    }
    if (state === "NEEDS_REVIEW") await advanceTo("FINANCIAL_CHECK", reason);
    if (state !== "FINANCIAL_CHECK") throw new Error("Cannot approve duplicate");
    // Share the automatic path’s commitment key to avoid charging the budget twice.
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
    await claimState.saveStageResult(claimId, "financial", financial);
    // Use the ledger result to decide which status to record.
    const decision = resolveDeterministicDecision({
      managerApproval: {
        action,
        managerId,
        reason
      },
      financial,
      policy: stages.policy,
      extraction: stages.extraction,
      verification: stages.fraud.verification,
      anomaly: stages.anomaly
    });
    await claimState.saveStageResult(claimId, "decision", decision);
    if (!["APPROVED", "REJECTED"].includes(decision.outcome)) throw new Error("Unknown financial result");
    await advanceTo(decision.outcome, decision.reasonCodes.join(", "));
    return {
      claimId,
      status: state
    };
  };
}
