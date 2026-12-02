import { useEffect, useState, useCallback } from "react";
import { Landmark, RefreshCw, Wallet } from "lucide-react";
import Navbar from "../../components/layout/Navbar.jsx";
import { financeApi } from "../../services/financeApi.js";
const money = n => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR"
}).format((n || 0) / 100);
// Manage budgets and record reimbursements in the finance workspace.
export function FinanceDashboard() {
  const [tab, setTab] = useState("budgets"),
    [page, setPage] = useState(1),
    [data, setData] = useState({
      items: [],
      total: 0
    }),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [settlement, setSettlement] = useState(null),
    [form, setForm] = useState({
      employeeId: "",
      period: new Date().toISOString().slice(0, 7),
      amount: ""
    });
  // Refresh balances, ledger entries and reimbursements.
  const load = useCallback(signal => {
    const fetchPage = {
      budgets: financeApi.getBudgets,
      ledger: financeApi.getLedgerEntries,
      audit: financeApi.getAuditEvents,
      reimbursements: financeApi.getReimbursements
    }[tab];
    return fetchPage({
      page,
      pageSize: 20
    }).then(result => {
      if (signal?.aborted) return;
      setError("");
      setData(result);
    }).catch(e => {
      if (signal?.aborted) return;
      setError(e.message);
      setData({
        items: [],
        total: 0
      });
    }).finally(() => {
      if (!signal?.aborted) setBusy(false);
    });
  }, [tab, page]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const refresh = () => {
    setBusy(true);
    setError("");
    return load();
  };
  // Save the budget for the employee and month.
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await financeApi.upsertBudget({
        employeeId: form.employeeId.trim(),
        period: form.period,
        limitMinor: Math.round(Number(form.amount) * 100)
      });
      setForm({
        ...form,
        amount: ""
      });
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  // Record payment using the reference from outside FlowClaim.
  async function settle(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await financeApi.settle(settlement.claimId, settlement.reference.trim());
      setSettlement(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  const cols = tab === "budgets" ? ["Employee", "Period", "Allocated", "Committed", "Remaining"] : tab === "ledger" ? ["Claim", "Employee", "Category", "Amount", "Committed at"] : tab === "reimbursements" ? ["Claim", "Employee", "Amount", "Payment reference", "Action"] : ["Action", "Actor", "Claim", "Time", "Details"];
  return <div className="fc-workspace">
    <Navbar />
    <main className="fc-work-main"><section className="fc-work-hero">
      <div>
        <span className="fc-eyebrow">WORKSPACE / TREASURY</span>
        <h1>Financial control</h1>
        <p>Manage budgets, review ledger entries, and record reimbursements.</p>
      </div>
      <button className="fc-btn fc-btn-secondary" onClick={refresh} disabled={busy}><RefreshCw size={16} />Refresh</button>
    </section>
      <section className="fc-metrics">
        <article className="fc-metric">
          <span>Records<Landmark size={18} /></span>
          <strong>
            {busy ? "—" : data.total}
          </strong>
          <small>Current view</small>
        </article>
      </section>
      <section className="fc-work-panel"><div className="fc-tabbar" role="tablist">
        {["budgets", "ledger", "reimbursements", "audit"].map(t => <button role="tab" aria-selected={t === tab} key={t} onClick={() => {
          if (tab !== t || page !== 1) {
            setBusy(true);
            setError("");
          }
          setTab(t);
          setPage(1);
          setSettlement(null);
        }}>
          {t === "budgets" ? "Employee budgets" : t === "ledger" ? "Financial ledger" : t === "reimbursements" ? "Reimbursements" : "Audit history"}
        </button>)}
      </div>
        {tab === "budgets" && <form className="fc-form" onSubmit={save}>
          <label>Employee ID<input required value={form.employeeId} onChange={e => setForm({
            ...form,
            employeeId: e.target.value
          })} /></label>
          <label>Period<input type="month" required value={form.period} onChange={e => setForm({
            ...form,
            period: e.target.value
          })} /></label>
          <label>Budget limit (INR)<input type="number" min="0" step=".01" required value={form.amount} onChange={e => setForm({
            ...form,
            amount: e.target.value
          })} /></label>
          <button className="fc-btn fc-btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Allocate / update budget"}
          </button>
        </form>}{tab === "reimbursements" && settlement && <form className="fc-form" onSubmit={settle}>
          <label>External payment reference<input required minLength={3} maxLength={128} value={settlement.reference} onChange={e => setSettlement({
            ...settlement,
            reference: e.target.value
          })} /></label>
          <p>Record only after the payment has actually been made. FlowClaim does not transfer funds.</p>
          <div className="fc-work-actions">
            <button className="fc-btn fc-btn-primary" disabled={saving}>Record settlement</button>
            <button type="button" className="fc-btn fc-btn-secondary" onClick={() => setSettlement(null)}>Cancel</button>
          </div>
        </form>}
        {error && <p className="fc-work-error" role="alert">
          {error}
        </p>}{busy ? <div className="fc-empty">Loading financial records…</div> : !data.items.length ? <div className="fc-empty">
          <Wallet size={28} />
          <h3>No records</h3>
        </div> : <div className="fc-table-scroll">
          <table className="fc-work-table">
            <thead>
              <tr>
                {cols.map(c => <th key={c}>
                  {c}
                </th>)}
              </tr>
            </thead>
            <tbody>
              {data.items.map((x, i) => <tr key={x.budgetId || x.entryId || x.id || i}>
                {tab === "budgets" ? <><td>
                  {x.employeeId}
                </td><td>
                    {x.period}
                  </td><td>
                    {money(x.limitMinor)}
                  </td><td>
                    {money(x.spentMinor)}
                  </td><td>
                    {money(x.limitMinor - x.spentMinor)}
                  </td></> : tab === "ledger" ? <><td>
                    {x.claimId}
                  </td><td>
                      {x.employeeId}
                    </td><td>
                      {x.category}
                    </td><td>
                      {money(x.amountMinor)}
                    </td><td>
                      {x.createdAt ? new Date(x.createdAt).toLocaleString() : "—"}
                    </td></> : tab === "reimbursements" ? <><td>
                      {x.claimId}
                    </td><td>
                        {x.employeeId}
                      </td><td>
                        {money(x.amountMinor)}
                      </td><td>
                        {x.paymentReference || "Unpaid"}
                      </td><td>
                        {x.paidAt ? <span className="fc-status ok">Paid</span> : <button className="fc-btn fc-btn-secondary" onClick={() => setSettlement({
                          claimId: x.claimId,
                          reference: ""
                        })}>Record payment</button>}
                      </td></> : <><td>
                        {x.action}
                      </td><td>
                    {x.actor}
                  </td><td>
                    {x.claimId || "—"}
                  </td><td>
                    {x.at ? new Date(x.at).toLocaleString() : "—"}
                  </td><td>
                    <details>
                      <summary>View</summary>
                      <pre style={{
                        whiteSpace: "pre-wrap",
                        maxWidth: 320
                      }}>
                        {JSON.stringify(x.detail, null, 2)}
                      </pre>
                    </details>
                  </td></>}
              </tr>)}
            </tbody>
          </table>
        </div>}
        <div className="fc-page-controls">
          <button className="fc-btn fc-btn-secondary" disabled={page === 1 || busy} onClick={() => {
            setBusy(true);
            setError("");
            setPage(p => p - 1);
          }}>Previous</button>
          <span>Page {page}</span>
          <button className="fc-btn fc-btn-secondary" disabled={busy || page * 20 >= data.total} onClick={() => {
            setBusy(true);
            setError("");
            setPage(p => p + 1);
          }}>Next</button>
        </div></section></main>
  </div>;
}
export const FinanceRoutes = FinanceDashboard;
export default FinanceDashboard;
