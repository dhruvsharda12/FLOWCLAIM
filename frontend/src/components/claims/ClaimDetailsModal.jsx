import { useState } from "react";
import { X } from "lucide-react";
import { apiRequest, tokenStorage } from "../../services/api";
import "./ClaimDetailsModal.css";
// Show the claim evidence and actions available in this workspace.
export default function ClaimDetailsModal({
  claim,
  isOpen,
  onClose,
  manager,
  onChanged,
  onCorrect
}) {
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!isOpen || !claim) return null;
  const s = claim.stageResults || {};
  const verification = s.fraud?.verification;
  const exact = verification?.verdict === "CONFIRMED_DUPLICATE";
  const suspected = verification?.verdict === "NEEDS_REVIEW";
  const duplicateLabel = exact ? "Exact duplicate" : suspected ? "Possible duplicate" : verification?.verdict === "NOT_DUPLICATE" ? "No duplicate found" : "Pending";
  const receipt = s.extraction?.ok ? s.extraction.data : null;
  const needsCorrection = claim.status === "NEEDS_CORRECTION";
  const canReview = ["NEEDS_REVIEW","POSSIBLE_DUPLICATE","NEEDS_CORRECTION"].includes(claim.status) && !claim.managerDecision;
  const canApproveMismatch = needsCorrection && receipt?.currency === claim.currency && claim.transitions?.at(-1)?.reason === "Receipt amount, currency or date differs from claim";
  const latestFailure = claim.failures?.at(-1);
  const financialStatus = s.financial?.status;
  const canRetryBudget = claim.status === "REJECTED" && !claim.managerDecision && !claim.ledgerTxId && ["NO_BUDGET", "INSUFFICIENT_BUDGET"].includes(financialStatus);
  const reviewReasons = claim.transitions?.at(-1)?.reason?.split(", ") || [];
  const processing = ["QUEUED", "SCREENING", "PARSING", "POLICY_CHECK", "ANOMALY_CHECK", "FINANCIAL_CHECK"].includes(claim.status);
  const formatAmount = minor => new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR"
  }).format(minor / 100);
  // Fetch the private receipt through the authenticated API.
  async function download() {
    setError("");
    try {
      const response = await fetch((import.meta.env.VITE_API_URL || "/api") + "/receipts/" + encodeURIComponent(claim.receiptKey), {
        headers: {
          Authorization: "Bearer " + tokenStorage.get()
        }
      });
      if (!response.ok) throw new Error("Receipt unavailable");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "receipt-" + claim.claimId + "." + (blob.type === "application/pdf" ? "pdf" : blob.type === "image/png" ? "png" : "jpg");
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e.message);
    }
  }
  // Send the claim back to verification after finance updates the budget.
  async function retry() {
    setBusy(true);
    setError("");
    try {
      await apiRequest("/claims/" + encodeURIComponent(claim.claimId) + "/submit", {
        method: "POST"
      });
      await onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const entries = [["Receipt extraction", s.extraction ? s.extraction.ok ? "Extracted successfully" : "Extraction failed" : "Pending"], ["Duplicate verification", duplicateLabel], ["Policy", s.policy?.outcome || "Pending"], ["Anomaly", s.anomaly ? s.anomaly.status + " · " + s.anomaly.score : "Pending"], ["Audit", s.audit ? s.audit.selected ? "Selected for review" : "Not selected" : "Pending"], ["Financial commitment", claim.ledgerTxId || "Not committed"]];
  // Send the manager’s action and reason, then refresh the claim list.
  async function decide(action) {
    setBusy(true);
    setError("");
    try {
      await apiRequest("/manager/claims/" + encodeURIComponent(claim.claimId) + "/decision", {
        method: "POST",
        body: JSON.stringify({
          action,
          reason
        })
      });
      setReason("");
      await onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="fc-modal-overlay">
    <section role="dialog" aria-modal="true" aria-label="Claim evidence" className="fc-modal-card fc-claim-form"><div className="fc-modal-header">
      <div>
        <h2>Claim evidence</h2>
        <p>{claim.description} · {claim.status.replaceAll("_", " ")}</p>
      </div>
      <button className="fc-btn fc-btn-secondary" aria-label="Close" onClick={() => {
        setReason("");
        setError("");
        onClose();
      }}>
        <X size={18} />
      </button>
    </div><div className="fc-detail-list">
        {entries.map(([k, v]) => <div key={k}>
          <span>
            {k}
          </span>
          <strong>
            {v}
          </strong>
        </div>)}
      </div>
      {exact && <p role="status">This file matches a receipt already submitted. Exact duplicates cannot be cleared as suspected matches.</p>}
      {suspected && <p role="status">{verification.reason || "Receipt evidence resembles another claim."} A manager must review this match.</p>}
      {manager && verification?.matchedClaimId && <div className="fc-detail-list">
        <div>
          <span>Matching claim reference</span>
          <strong>
            {verification.matchedClaimId}
          </strong>
        </div>
      </div>}
      {s.extraction && !s.extraction.ok && <p className="fc-work-error" role="status">
        {s.extraction.message || "Receipt details could not be read."}
      </p>}
      {processing && latestFailure && <p className="fc-work-error" role="status">Latest processing failure. {latestFailure.message}</p>}
      {claim.status === "QUEUED" && <p role="status">Waiting for a verification worker to pick up this claim.</p>}
      {claim.status === "NEEDS_REVIEW" && reviewReasons.includes("NO_VISUAL_HASH") && <p role="status">A manager must review this receipt because an image fingerprint was unavailable.</p>}
      {claim.status === "NEEDS_REVIEW" && reviewReasons.includes("RANDOM_AUDIT") && <p role="status">This claim was selected for audit and needs manager review.</p>}
      {financialStatus === "NO_BUDGET" && <p role="status">No budget is allocated for this employee and expense month.</p>}
      {financialStatus === "INSUFFICIENT_BUDGET" && <p role="status">The remaining budget for this employee and expense month is below the claim amount.</p>}
      {!manager && canRetryBudget && <button className="fc-btn fc-btn-primary" disabled={busy} onClick={retry}>Retry after budget allocation</button>}
      {receipt && <div className="fc-detail-list">
        <div>
          <span>Extracted merchant</span>
          <strong>
            {receipt.merchant}
          </strong>
        </div>
        <div>
          <span>Receipt date</span>
          <strong>
            {receipt.transactionDate}
          </strong>
        </div>
        <div>
          <span>Claimed expense date</span>
          <strong>
            {String(claim.expenseDate).slice(0, 10)}
          </strong>
        </div>
        <div>
          <span>Receipt amount</span>
          <strong>
            {formatAmount(receipt.totalMinor)}
          </strong>
        </div>
        <div>
          <span>Claimed amount</span>
          <strong>
            {formatAmount(claim.amountMinor)}
          </strong>
        </div>
      </div>}
      {s.policy?.violations?.length > 0 && <div>
        <h3>Policy findings</h3>
        {s.policy.violations.map(v => <p key={v.code}>{v.code}: {v.description}</p>)}
      </div>}
      {claim.receiptKey && <button className="fc-btn fc-btn-secondary" onClick={download}>Download original receipt</button>}{!manager && ["DRAFT", "QUEUED"].includes(claim.status) && <button className="fc-btn fc-btn-primary" disabled={busy} onClick={retry}>Submit / retry queue</button>}{!manager && claim.status === "NEEDS_CORRECTION" && <button className="fc-btn fc-btn-primary" onClick={() => onCorrect(claim)}>Correct claim</button>}{s.summary && <div>
        <h3>Verification explanation</h3>
        <p>
          {typeof s.summary === "string" ? s.summary : s.summary.text}
        </p>
      </div>}<h3>Transition history</h3><div className="fc-detail-list">
        {(claim.transitions || []).map((t, i) => <div key={i}>
          <span>{t.from} → {t.to}</span>
          <strong>
            {t.reason || t.actor}
          </strong>
        </div>)}
      </div>
      {error && <p className="fc-work-error" role="alert">
        {error}
      </p>}
      {manager && needsCorrection && !canApproveMismatch && <p role="status">The employee must correct the receipt evidence and resubmit.</p>}
      {manager && canApproveMismatch && <p role="status">Emergency approval accepts the submitted amount and expense date. The claim still goes through duplicate, policy, and budget checks.</p>}
      {manager && !canReview && <p role="status">Read-only claim evidence. No manual decision is available in this state.</p>}
      {manager && canReview && (!needsCorrection || canApproveMismatch) && <form onSubmit={e => e.preventDefault()}>
        <label>Review justification
          <textarea aria-describedby="review-justification-help" minLength={5} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} />
        </label>
        <small id="review-justification-help">Enter at least 5 characters to enable a review action.</small>
        <div className="fc-work-actions">
          {!needsCorrection && <button type="button" className="fc-btn fc-btn-danger" disabled={busy || reason.trim().length < 5} onClick={() => decide("REJECT")}>Reject</button>}
          {canApproveMismatch && <button type="button" className="fc-btn fc-btn-primary" disabled={busy || reason.trim().length < 5} onClick={() => decide("APPROVE_RECEIPT_MISMATCH")}>Authorize emergency exception</button>}
          {claim.status === "POSSIBLE_DUPLICATE" && suspected && verification.matchedClaimId && <button type="button" className="fc-btn fc-btn-secondary" disabled={busy || reason.trim().length < 5} onClick={() => decide("CLEAR_DUPLICATE")}>Clear suspected duplicate &amp; reverify</button>}
          {claim.status === "NEEDS_REVIEW" && <button type="button" className="fc-btn fc-btn-primary" disabled={busy || reason.trim().length < 5} onClick={() => decide("APPROVE")}>Authorize commitment</button>}
        </div>
      </form>}</section>
  </div>;
}
