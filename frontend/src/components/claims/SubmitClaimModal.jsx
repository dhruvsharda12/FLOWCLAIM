import { useState } from "react";
import { X, UploadCloud } from "lucide-react";
import { apiRequest, tokenStorage } from "../../services/api";
import "./SubmitClaimModal.css";
// Use the same form for a new claim or a correction.
export default function SubmitClaimModal({
  isOpen,
  onClose,
  onClaimSubmitted,
  correction
}) {
  const [form, setForm] = useState(correction ? {
    category: correction.category,
    expenseDate: String(correction.expenseDate).slice(0, 10),
    amount: String(correction.amountMinor / 100),
    description: correction.description
  } : {
    category: "Travel",
    expenseDate: new Date().toISOString().slice(0, 10),
    amount: "",
    description: ""
  }),
    [file, setFile] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [draft, setDraft] = useState(null);
  if (!isOpen) return null;
  const set = (k, v) => setForm(f => ({
    ...f,
    [k]: v
  }));
  // Save the receipt and claim details before submitting for verification.
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let id = draft;
      if (!id) {
        let receiptKey = correction?.receiptKey;
        if (file) {
          const body = new FormData();
          body.append("file", file);
          const base = import.meta.env.VITE_API_URL || "/api";
          const response = await fetch(base + "/receipts/upload", {
            method: "POST",
            body,
            headers: {
              Authorization: "Bearer " + tokenStorage.get()
            }
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.message || "Receipt upload failed");
          receiptKey = data.data.receiptKey;
        }
        if (!receiptKey) throw new Error("Choose a receipt first");
        const created = await apiRequest(correction ? "/claims/" + encodeURIComponent(correction.claimId) : "/claims", {
          method: correction ? "PATCH" : "POST",
          body: JSON.stringify({
            ...form,
            amount: Number(form.amount),
            receiptKey,
            currency: "INR"
          })
        });
        id = created.claim.claimId;
        setDraft(id);
      }
      await apiRequest("/claims/" + encodeURIComponent(id) + "/submit", {
        method: "POST"
      });
      setDraft(null);
      setFile(null);
      setForm({
        category: "Travel",
        expenseDate: new Date().toISOString().slice(0, 10),
        amount: "",
        description: ""
      });
      onClaimSubmitted();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="fc-modal-overlay">
    <section role="dialog" aria-modal="true" aria-label="New expense claim" className="fc-modal-card fc-claim-form">
      <div className="fc-modal-header">
        <div>
          <h2>
            {correction ? "Correct expense claim" : "New expense claim"}
          </h2>
          <p>Provide accurate details and supporting receipt.</p>
        </div>
        <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <form onSubmit={submit}>
        {error && <p className="fc-work-error" role="alert">
          {error}
        </p>}{draft && <p>Draft saved. Retry submission without uploading again.</p>}
        <fieldset disabled={busy || !!draft}><label className="fc-upload-area">
          <UploadCloud size={26} />
          <strong>
            {file ? file.name : correction ? "Keep existing receipt or choose replacement" : "Choose a receipt"}
          </strong>
          <small>JPEG, PNG or PDF · Maximum 10 MB</small>
          <input type="file" accept="image/jpeg,image/png,application/pdf" required={!draft && !correction} onChange={e => setFile(e.target.files[0])} />
        </label>
          <label>Business purpose<textarea required maxLength={1000} value={form.description} onChange={e => set("description", e.target.value)} /></label>
          <div className="fc-form-grid">
            <label>Category<select value={form.category} onChange={e => set("category", e.target.value)}>
              {["Travel", "Food", "Accommodation", "Fuel", "Office Supplies", "Other"].map(c => <option key={c}>
                {c}
              </option>)}
            </select></label>
            <label>Expense date<input required type="date" max={new Date().toISOString().slice(0, 10)} value={form.expenseDate} onChange={e => set("expenseDate", e.target.value)} /></label>
          </div>
          <label>Amount (INR)<input required type="number" min=".01" max="1000000" step=".01" value={form.amount} onChange={e => set("amount", e.target.value)} /></label></fieldset><div className="fc-work-actions">
          <button className="fc-btn fc-btn-secondary" type="button" disabled={busy} onClick={onClose}>Close</button>
          <button className="fc-btn fc-btn-primary" disabled={busy}>
            {busy ? "Submitting…" : draft ? "Retry submission" : "Submit for verification"}
          </button>
        </div></form>
    </section>
  </div>;
}
