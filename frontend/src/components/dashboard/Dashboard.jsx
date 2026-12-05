import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, FileText, CheckCircle2, AlertTriangle, Search, ArrowUpRight } from "lucide-react";
import { useAuth } from "../../context/useAuth.js";
import { apiRequest } from "../../services/api";
import Navbar from "../layout/Navbar";
import SubmitClaimModal from "../claims/SubmitClaimModal";
import ClaimDetailsModal from "../claims/ClaimDetailsModal";
import "./Dashboard.css";

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const reviewStatuses = ["NEEDS_REVIEW", "POSSIBLE_DUPLICATE", "NEEDS_CORRECTION"];
const committedStatuses = ["APPROVED", "PAID"];

// Convert stored paise to rupees for display.
function formatAmount(amountMinor) {
  return currencyFormatter.format((amountMinor || 0) / 100);
}

// Turn an API status like NEEDS_REVIEW into a readable label.
function formatStatus(status) {
  return status?.replaceAll("_", " ").toLowerCase().replace(/^./, letter => letter.toUpperCase());
}

// Pick the badge style for the claim status.
function statusTone(status) {
  if (committedStatuses.includes(status)) return "ok";
  if (reviewStatuses.includes(status)) return "warn";
  return status === "REJECTED" ? "bad" : "neutral";
}

// Employees see their claims here. Managers see assigned exceptions.
export default function Dashboard() {
  const { user, role } = useAuth();
  const manager = role === "manager";
  const [claims, setClaims] = useState([]);
  const [managerScope,setManagerScope]=useState("all");
  const [assignedCount,setAssignedCount]=useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  // Search and status filters work on the list already loaded.
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  // Keep track of the claim form and the selected details dialog.
  const [open, setOpen] = useState(false);
  const [correction, setCorrection] = useState(null);
  const [selectedClaimId, setSelectedClaimId] = useState(null);
  const activeLoad = useRef(null);

  // Cancel an older request so its result cannot replace the current list.
  const load = useCallback(async () => {
    activeLoad.current?.abort();
    const controller = new AbortController();
    activeLoad.current = controller;
    const { signal } = controller;
    try {
      // Use the endpoint for the signed-in workspace.
      const result = await apiRequest(manager ? "/manager/claims?scope="+managerScope : "/claims/my", {
        signal,
        cache: "no-store"
      });
      if (signal.aborted) return;
      setClaims(result.claims);
      if(manager)setAssignedCount(result.assignedEmployeeCount??null);
      setFilter(currentFilter => result.claims.some(claim => claim.status === currentFilter) ? currentFilter : "ALL");
      setError("");
    } catch (error) {
      if (!signal.aborted) setError(error.message);
    } finally {
      if (!signal.aborted) {
        activeLoad.current = null;
        setBusy(false);
      }
    }
  }, [manager,managerScope]);
  useEffect(() => {
    // Poll for worker updates and refresh when the tab gets focus.
    const initialLoad = setTimeout(load, 0);
    const timer = setInterval(() => {
      if (!activeLoad.current) void load();
    }, 10000);
    window.addEventListener("focus", load);
    return () => {
      clearTimeout(initialLoad);
      clearInterval(timer);
      window.removeEventListener("focus", load);
      activeLoad.current?.abort();
    };
  }, [load]);
  // Show the loading state for a manual refresh.
  const refresh = () => {
    setBusy(true);
    return load();
  };
  // Resolve the selected ID again so the dialog reflects the latest response.
  const selectedClaim = claims.find(claim => claim.claimId === selectedClaimId);
  const searchText = search.toLowerCase();
  // Apply the status filter before matching the search text.
  const visibleClaims = claims.filter(claim => {
    if (filter !== "ALL" && claim.status !== filter) return false;
    const searchableFields = [claim.description, claim.claimId, claim.category, claim.employeeId];
    return searchableFields.some(value => String(value || "").toLowerCase().includes(searchText));
  });
  // Calculate the workspace totals from the full list.
  const total = claims.reduce((sum, claim) => sum + (claim.amountMinor || 0), 0);
  const committedClaims = claims.filter(claim => committedStatuses.includes(claim.status));
  const pending = claims.filter(claim => reviewStatuses.includes(claim.status));
  const stats = [{
    name: manager ? "Assigned claims" : "Total submitted",
    value: claims.length,
    icon: FileText
  }, {
    name: "Claim value",
    value: formatAmount(total),
    icon: ArrowUpRight
  }, {
    name: manager ? "Awaiting review" : "Committed value",
    value: manager ? pending.length : formatAmount(committedClaims.reduce((sum, claim) => sum + claim.amountMinor, 0)),
    icon: CheckCircle2
  }, {
    name: "Exceptions",
    value: pending.length,
    icon: AlertTriangle
  }];
  return <div className="fc-workspace">
    <Navbar />
    <main className="fc-work-main">
      <section className="fc-work-hero">
        <div>
          <span className="fc-eyebrow">WORKSPACE / {manager ? "REVIEW" : "EXPENSES"}</span>
          <h1>
            {manager ? "Manager claims" : "Expense overview"}
          </h1>
          <p>
            {manager ? "Track submitted claims from assigned employees, including automatic decisions, and review exceptions." : "Welcome, " + (user?.name || "employee") + ". Submit receipts and track verification from intake to financial commitment."}
          </p>
        </div>
        <div className="fc-work-actions">
          <button className="fc-btn fc-btn-secondary" onClick={refresh} disabled={busy}><RefreshCw size={16} /> Refresh</button>
          {!manager && <button className="fc-btn fc-btn-primary" onClick={() => {
            setCorrection(null);
            setOpen(true);
          }}><Plus size={18} /> New claim</button>}
        </div>
      </section>
      <section className="fc-metrics">
        {stats.map(({
          name,
          value,
          icon: Icon
        }) => <article className="fc-metric" key={name}>
            <span>
              {name}
              <Icon size={18} />
            </span>
            <strong>
              {busy ? "—" : value}
            </strong>
          </article>)}
      </section>
      <section className="fc-work-panel"><div className="fc-panel-head">
        <div>
          <h2>
            {manager ? managerScope==="all"?"All submitted claims":"Assigned exceptions" : "Your claims"}
          </h2>
        </div>
        <div className="fc-work-actions">
          {manager&&<select aria-label="Manager claim view" value={managerScope} onChange={e=>{setBusy(true);setFilter("ALL");setSelectedClaimId(null);setManagerScope(e.target.value);}}><option value="all">All submitted claims</option><option value="review">Needs review only</option></select>}
          <label className="fc-search">
            <Search size={16} />
            <input aria-label="Search claims" placeholder="Search claims" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <select aria-label="Filter status" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="ALL">All statuses</option>
            {[...new Set(claims.map(c => c.status))].map(s => <option key={s} value={s}>
              {formatStatus(s)}
            </option>)}
          </select>
        </div>
      </div>
        {manager&&assignedCount===0&&<p role="status" style={{padding:"0 20px"}}>No active employees are assigned to you. Ask an administrator to assign employees to your manager account.</p>}
        {manager&&assignedCount>0&&<p style={{padding:"0 20px"}}>{assignedCount} assigned employee{assignedCount===1?"":"s"} · Showing up to 200 most recently updated claims.</p>}
        {error && <p className="fc-work-error" role="alert">
          {error}
        </p>}
        {busy ? <div className="fc-empty">Loading claims…</div> : visibleClaims.length === 0 ? <div className="fc-empty">
          <FileText size={28} />
          <h3>
            {search || filter !== "ALL" ? "No matching claims" : "No claims to display"}
          </h3>
          <p>
            {search || filter !== "ALL" ? "Change your search or status filter." : manager ? (managerScope==="review"?"No assigned claims currently require review. Switch to All submitted claims to see processing and completed claims.":"Submitted claims from assigned employees will appear here. Drafts are not included.") : "Submit a receipt to begin verification."}
          </p>
        </div> : <div className="fc-table-scroll">
          <table className="fc-work-table">
            <thead>
              <tr>
                <th>Claim / purpose</th>
                <th>Category</th>
                <th>Expense date</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleClaims.map(claim => <tr key={claim.claimId}>
                <td>
                  <strong>
                    {claim.description}
                  </strong>
                  <small>
                    {manager ? claim.employeeId : claim.claimId.slice(0, 12)}
                  </small>
                </td>
                <td>
                  {claim.category}
                </td>
                <td>
                  {String(claim.expenseDate).slice(0, 10)}
                </td>
                <td className="fc-money">
                  {formatAmount(claim.amountMinor)}
                </td>
                <td>
                  <span className={"fc-status " + statusTone(claim.status)}>
                    {formatStatus(claim.status)}
                  </span>
                </td>
                <td>
                  <button className="fc-btn fc-btn-secondary" onClick={() => setSelectedClaimId(claim.claimId)}>Details</button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      </section><section className="fc-work-panel fc-info-panel">
        <ShieldInfo />
        <div>
          <h3>Evidence before approval</h3>
          <p>Receipt extraction, duplicate detection, company policy and anomaly checks must precede a real ledger commitment. Review flags do not by themselves establish fraud.</p>
        </div>
      </section>
    </main>
    {open && <SubmitClaimModal key={correction?.claimId || "new"} isOpen={open} correction={correction} onClose={() => setOpen(false)} onClaimSubmitted={refresh} />}
    <ClaimDetailsModal claim={selectedClaim} isOpen={!!selectedClaim} manager={manager} onClose={() => setSelectedClaimId(null)} onChanged={refresh} onCorrect={claim => {
      setSelectedClaimId(null);
      setCorrection(claim);
      setOpen(true);
    }} />
  </div>;
}
// Show the icon beside the verification note.
function ShieldInfo() {
  return <CheckCircle2 size={24} />;
}
