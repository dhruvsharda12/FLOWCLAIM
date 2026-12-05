import { useState, useEffect, useCallback } from "react";
import { RefreshCw, Activity } from "lucide-react";
import Navbar from "../../components/layout/Navbar.jsx";
import { adminApi } from "../../services/adminApi.js";
// Manage staff access, policy versions and the processing queue.
export function AdminDashboard() {
  const [tab, setTab] = useState("users"),
    [page, setPage] = useState(1),
    [draftSearch,setDraftSearch]=useState(""),
    [search,setSearch]=useState(""),
    [accountState,setAccountState]=useState("all"),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [editing, setEditing] = useState(null),
    [saving, setSaving] = useState(false),
    [policyText, setPolicyText] = useState(""),
    [managers,setManagers]=useState([]),
    [managerListError,setManagerListError]=useState("");
  // Refresh the data for the admin workspace.
  const load = useCallback(signal => {
    const request = tab === "users" ? adminApi.getUsers({
      page,
      pageSize: 20,
      search, state:accountState
    }) : tab === "processing" ? adminApi.getProcessingStats() : tab === "policies" ? adminApi.getActivePolicy() : adminApi.getSystemHealth();
    return request.then(result => {
      if (signal?.aborted) return;
      setError("");
      setData(result);
      if (tab === "policies") setPolicyText(JSON.stringify({
        name: result.name,
        rules: result.rules
      }, null, 2));
    }).catch(e => {
      if (signal?.aborted) return;
      setError(e.message);
      setData(tab === "health" && e.status === 503 && e.data?.databases ? e.data : null);
    }).finally(() => {
      if (!signal?.aborted) setBusy(false);
    });
  }, [tab, page, search, accountState]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  // Reload the account list when returning from a registration in another tab.
  useEffect(()=>{
    if(tab!=="users"||editing||saving)return;
    const onFocus=()=>{void load();};
    window.addEventListener("focus",onFocus);
    return()=>window.removeEventListener("focus",onFocus);
  },[tab,editing,saving,load]);
  const editingId=editing?.id;
  useEffect(()=>{
    if(!editingId)return;
    let active=true;setManagers([]);setManagerListError("");
    (async()=>{try{
      const first=await adminApi.getUsers({role:"manager",state:"active",pageSize:100,page:1});
      const all=[...first.items];
      for(let p=2;p<=Math.ceil(first.total/100);p++){
        const next=await adminApi.getUsers({role:"manager",state:"active",pageSize:100,page:p});all.push(...next.items);
      }
      if(active)setManagers(all);
    }catch(e){if(active)setManagerListError("Unable to load managers: "+e.message);}})();
    return()=>{active=false;};
  },[editingId]);
  // Open the selected editor with the current values.
  const showEditor = useCallback(dialog => {
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const refresh = () => {
    setBusy(true);
    setError("");
    return load();
  };
  // Save the selected employee’s access and manager settings.
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await adminApi.updateUser(editing.id, {
        role: editing.role,
        active: editing.active,
        managerId: editing.managerId?.trim() || null
      });
      setEditing(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  // Send the edited policy to the API for validation and publication.
  async function publish(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await adminApi.publishPolicy(JSON.parse(policyText));
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  // Ask the API to re-queue an eligible claim.
  async function retry(id) {
    setSaving(true);
    try {
      await adminApi.retryFailedClaim(id);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  return <div className="fc-workspace">
    <Navbar />
    <main className="fc-work-main">
      <section className="fc-work-hero">
        <div>
          <span className="fc-eyebrow">WORKSPACE / SYSTEM OPERATIONS</span>
          <h1>Administration</h1>
          <p>Manage authorized users, assign reviewers and monitor claim processing.</p>
        </div>
        <button className="fc-btn fc-btn-secondary" onClick={refresh} disabled={busy}><RefreshCw size={16} /> Refresh</button>
      </section>
      <section className="fc-work-panel">
        <div className="fc-tabbar" role="tablist">
          {["users", "policies", "processing", "health"].map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => {
            if (tab !== t || page !== 1) {
              setBusy(true);
              setError("");
            }
            setTab(t);
            setPage(1);
            setEditing(null);
          }}>
            {t === "users" ? "Users & roles" : t === "processing" ? "Processing queue" : t === "policies" ? "Expense policies" : "System health"}
          </button>)}
        </div>
        {tab === "users" && <div style={{padding:"16px 20px"}}>
          <p>New registrations appear first. Inactive accounts must be activated by an administrator before sign-in.</p>
          <form onSubmit={e=>{e.preventDefault();const value=draftSearch.trim();if(value===search&&page===1){void refresh();return;}setBusy(true);setPage(1);setSearch(value);}} style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"end"}}>
            <label style={{flex:"1 1 240px"}}>Find user<input className="fc-input" type="search" value={draftSearch} maxLength={255} onChange={e=>setDraftSearch(e.target.value)} placeholder="Email, name or employee ID" /></label>
            <label>Account state<select className="fc-input" value={accountState} onChange={e=>{setBusy(true);setPage(1);setAccountState(e.target.value);}}><option value="all">All accounts</option><option value="inactive">Inactive / awaiting activation</option><option value="active">Active</option></select></label>
            <button type="submit" className="fc-btn fc-btn-primary">Search</button>
            <button type="button" className="fc-btn fc-btn-secondary" onClick={()=>{setDraftSearch("");if(!search&&accountState==="all"&&page===1){void refresh();return;}setBusy(true);setSearch("");setAccountState("all");setPage(1);}}>Clear</button>
          </form>
          {!busy&&data?.items&&<p role="status">{data.total} matching account{data.total===1?"":"s"}</p>}
        </div>}
        {error && !editing && <p className="fc-work-error" role="alert">
          {error}
        </p>}
        {busy ? <div className="fc-empty">Loading operations data…</div> : tab === "users" && data ? <><div className="fc-table-scroll">
          <table className="fc-work-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>ID / Department</th>
                <th>Role</th>
                <th>Manager ID</th>
                <th>Account</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length===0&&<tr><td colSpan={6}>No matching accounts. Check the email or clear the filters.</td></tr>}
              {data.items.map(u => <tr key={u.id}>
                <td>
                  <strong>
                    {u.name}
                  </strong>
                  <small>
                    {u.email}
                  </small>
                </td>
                <td>
                  {u.employeeId}
                  <small>
                    {u.department}
                  </small>
                </td>
                <td>
                  {u.role.replaceAll("_", " ")}
                </td>
                <td>
                  {u.managerId ?? "—"}
                </td>
                <td>
                  <span className={"fc-status " + (u.active ? "ok" : "bad")}>
                    {u.active ? "Active" : "Inactive"}
                  </span>
                </td>
                <td>
                  <button className="fc-btn fc-btn-secondary" type="button" onClick={() => {
                    setError("");
                    setEditing({
                      ...u
                    });
                  }}>{u.active?"Edit":"Review / activate"}</button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div><div className="fc-page-controls"><button className="fc-btn fc-btn-secondary" disabled={page === 1} onClick={() => {
          setBusy(true);
          setError("");
          setPage(p => p - 1);
        }}>Previous</button>Page {page}<button className="fc-btn fc-btn-secondary" disabled={page * 20 >= data.total} onClick={() => {
          setBusy(true);
          setError("");
          setPage(p => p + 1);
        }}>Next</button></div>{editing && <dialog ref={showEditor} className="fc-user-editor" aria-labelledby="fc-user-editor-title" onCancel={event => {
          event.preventDefault();
          if (!saving) {
            setError("");
            setEditing(null);
          }
        }}>
          <h2 id="fc-user-editor-title">Edit {editing.name}</h2>
          <form onSubmit={save} className="fc-form">
            <label>Role<select value={editing.role} onChange={e => setEditing({
              ...editing,
              role: e.target.value
            })}>
              {["employee", "manager", "finance_manager", "admin"].map(r => <option key={r}>
                {r}
              </option>)}
            </select></label>
            <label>Assigned manager<select value={editing.managerId??""} onChange={e=>setEditing({...editing,managerId:e.target.value})}>
              <option value="">No manager assigned</option>
              {editing.managerId&&!managers.some(m=>m.employeeId===editing.managerId)&&<option value={editing.managerId}>{editing.managerId} (current assignment)</option>}
              {managers.filter(m=>m.id!==editing.id).map(m=><option key={m.id} value={m.employeeId}>{m.name} · {m.email} · {m.employeeId}</option>)}
            </select></label>
            <small>Assign an active manager to this employee so their submitted claims appear in that manager's workspace.</small>
            {managerListError&&<p role="alert">{managerListError}</p>}
            <label>Account state<select value={String(editing.active)} onChange={e => setEditing({
              ...editing,
              active: e.target.value === "true"
            })}>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select></label>
            {error && <p className="fc-work-error" role="alert">
              {error}
            </p>}
            <div className="fc-work-actions">
              <button className="fc-btn fc-btn-primary" disabled={saving}>Save changes</button>
              <button type="button" className="fc-btn fc-btn-secondary" disabled={saving} onClick={() => {
                setError("");
                setEditing(null);
              }}>Cancel</button>
            </div>
          </form></dialog>}</> : tab === "processing" && data ? <><div className="fc-panel-head">
            <h2>Queue counts</h2>
            <p role="status">
              {data.workers == null ? "Worker count unavailable" : data.workers === 0 ? "No verification worker connected" : data.workers + " verification worker" + (data.workers === 1 ? "" : "s") + " connected"}
            </p>
            {data.budgetCount === 0 && <p role="status">No employee budgets are configured for {data.budgetPeriod}.</p>}
          </div><div className="fc-detail-list" style={{
            margin: 20
          }}>
              {Object.entries(data.queue || {}).map(([k, v]) => <div key={k}>
                <span>
                  {k}
                </span>
                <strong>
                  {v}
                </strong>
              </div>)}
            </div><div className="fc-panel-head">
              <h2>Recent processing failures</h2>
            </div><div className="fc-table-scroll">
              <table className="fc-work-table">
                <thead>
                  <tr>
                    <th>Claim</th>
                    <th>Status</th>
                    <th>Latest failure</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.failures || []).map(c => <tr key={c.claimId}>
                    <td>
                      {c.claimId}
                    </td>
                    <td>
                      {c.status}
                    </td>
                    <td>
                      {c.failures.at(-1)?.message}
                    </td>
                    <td>
                      <button className="fc-btn fc-btn-secondary" disabled={saving} onClick={() => retry(c.claimId)}>Retry failed job</button>
                    </td>
                  </tr>)}
                </tbody>
              </table>
            </div></> : tab === "policies" && data ? <div style={{
              padding: 24
            }}>
              <h2>Active policy · version {data.version}</h2>
              <p>Publish a new version with validated rule dependencies and conditions.</p>
              <form className="fc-policy-editor" onSubmit={publish}>
                <label>Policy definition<textarea rows={18} required value={policyText} onChange={e => setPolicyText(e.target.value)} /></label>
                <button className="fc-btn fc-btn-primary" disabled={saving}>Publish new version</button>
              </form>
            </div> : tab === "health" && data ? <div className="fc-detail-list" style={{
              margin: 20
            }}>
              {Object.entries(data.databases || {}).map(([k, v]) => <div key={k}>
                <span>
                  {k}
                </span>
                <strong>
                  {v}
                </strong>
              </div>)}
            </div> : <div className="fc-empty"><Activity size={24} />No data available</div>}
      </section>
    </main>
  </div>;
}
export const AdminRoutes = AdminDashboard;
export default AdminDashboard;
