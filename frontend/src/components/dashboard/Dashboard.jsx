import {useCallback,useEffect,useState} from "react";
import {Plus,RefreshCw,FileText,CheckCircle2,AlertTriangle,Search,ArrowUpRight} from "lucide-react";
import {useAuth} from "../../context/useAuth.js";
import {apiRequest} from "../../services/api";
import Navbar from "../layout/Navbar";
import SubmitClaimModal from "../claims/SubmitClaimModal";
import ClaimDetailsModal from "../claims/ClaimDetailsModal";
import "./Dashboard.css";
const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format((n||0)/100);
const label=s=>s?.replaceAll("_"," ").toLowerCase().replace(/^./,x=>x.toUpperCase());
const review=["NEEDS_REVIEW","POSSIBLE_DUPLICATE","NEEDS_CORRECTION"];
export default function Dashboard(){
 const {user,role}=useAuth(),manager=role==="manager";
 const [claims,setClaims]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState(""),[search,setSearch]=useState(""),[filter,setFilter]=useState("ALL"),[open,setOpen]=useState(false),[correction,setCorrection]=useState(null),[selected,setSelected]=useState(null);
 const load=useCallback(signal=>apiRequest(manager?"/manager/claims":"/claims/my",{signal}).then(r=>{
  if(signal?.aborted)return;
  setClaims(r.claims);
  setError("");
 }).catch(e=>{if(!signal?.aborted)setError(e.message);}).finally(()=>{if(!signal?.aborted)setBusy(false);}),[manager]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);const timer=setInterval(()=>load(controller.signal),10000);return()=>{clearInterval(timer);controller.abort();};},[load]);
 const refresh=()=>{setBusy(true);return load();};
 const current=claims.find(c=>c.claimId===selected);
 const shown=claims.filter(c=>(filter==="ALL"||c.status===filter)&&[c.description,c.claimId,c.category,c.employeeId].some(v=>String(v||"").toLowerCase().includes(search.toLowerCase())));
 const total=claims.reduce((s,c)=>s+(c.amountMinor||0),0),approved=claims.filter(c=>["APPROVED","PAID"].includes(c.status)),pending=claims.filter(c=>review.includes(c.status));
 const stats=[{name:manager?"Assigned claims":"Total submitted",value:claims.length,icon:FileText},{name:"Claim value",value:money(total),icon:ArrowUpRight},{name:manager?"Awaiting review":"Committed value",value:manager?pending.length:money(approved.reduce((s,c)=>s+c.amountMinor,0)),icon:CheckCircle2},{name:"Exceptions",value:pending.length,icon:AlertTriangle}];
 return <div className="fc-workspace"><Navbar/><main className="fc-work-main">
 <section className="fc-work-hero"><div><span className="fc-eyebrow">WORKSPACE / {manager?"REVIEW":"EXPENSES"}</span><h1>{manager?"Review queue":"Expense overview"}</h1><p>{manager?"Inspect evidence and resolve assigned exceptions.":"Welcome, "+(user?.name||"employee")+". Submit receipts and track verification from intake to financial commitment."}</p></div><div className="fc-work-actions"><button className="fc-btn fc-btn-secondary" onClick={refresh} disabled={busy}><RefreshCw size={16}/> Refresh</button>{!manager&&<button className="fc-btn fc-btn-primary" onClick={()=>{setCorrection(null);setOpen(true);}}><Plus size={18}/> New claim</button>}</div></section>
 <section className="fc-metrics">{stats.map(({name,value,icon:Icon})=><article className="fc-metric" key={name}><span>{name}<Icon size={18}/></span><strong>{busy?"—":value}</strong></article>)}</section>
 <section className="fc-work-panel"><div className="fc-panel-head"><div><h2>{manager?"Assigned exceptions":"Your claims"}</h2></div><div className="fc-work-actions"><label className="fc-search"><Search size={16}/><input aria-label="Search claims" placeholder="Search claims" value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Filter status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All statuses</option>{[...new Set(claims.map(c=>c.status))].map(s=><option key={s} value={s}>{label(s)}</option>)}</select></div></div>
 {error&&<p className="fc-work-error" role="alert">{error}</p>}{busy?<div className="fc-empty">Loading claims…</div>:shown.length===0?<div className="fc-empty"><FileText size={28}/><h3>{search||filter!=="ALL"?"No matching claims":"No claims to display"}</h3><p>{search||filter!=="ALL"?"Change your search or status filter.":manager?"Assigned exceptions will appear here.":"Submit a receipt to begin verification."}</p></div>:<div className="fc-table-scroll"><table className="fc-work-table"><thead><tr><th>Claim / purpose</th><th>Category</th><th>Expense date</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody>{shown.map(c=><tr key={c.claimId}><td><strong>{c.description}</strong><small>{manager?c.employeeId:c.claimId.slice(0,12)}</small></td><td>{c.category}</td><td>{String(c.expenseDate).slice(0,10)}</td><td className="fc-money">{money(c.amountMinor)}</td><td><span className={"fc-status "+(["APPROVED","PAID"].includes(c.status)?"ok":review.includes(c.status)?"warn":c.status==="REJECTED"?"bad":"neutral")}>{label(c.status)}</span></td><td><button className="fc-btn fc-btn-secondary" onClick={()=>setSelected(c.claimId)}>Details</button></td></tr>)}</tbody></table></div>}
 </section><section className="fc-work-panel fc-info-panel"><ShieldInfo/><div><h3>Evidence before approval</h3><p>Receipt extraction, duplicate detection, company policy and anomaly checks must precede a real ledger commitment. Review flags do not by themselves establish fraud.</p></div></section>
 </main>{open&&<SubmitClaimModal key={correction?.claimId||"new"} isOpen={open} correction={correction} onClose={()=>setOpen(false)} onClaimSubmitted={refresh}/>}<ClaimDetailsModal claim={current} isOpen={!!current} manager={manager} onClose={()=>setSelected(null)} onChanged={refresh} onCorrect={c=>{setSelected(null);setCorrection(c);setOpen(true);}}/></div>;
}
function ShieldInfo(){return <CheckCircle2 size={24}/>;}
