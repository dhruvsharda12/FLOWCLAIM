import React,{useCallback,useEffect,useState} from "react";
import {Plus,RefreshCw,FileText,CheckCircle2,AlertTriangle,Search,ArrowUpRight} from "lucide-react";
import {useAuth} from "../../context/AuthContext";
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
 const load=useCallback(async(silent=false)=>{if(silent!==true)setBusy(true);try{const r=await apiRequest(manager?"/manager/claims":"/claims/my");setClaims(r.claims);setError("");}catch(e){setError(e.message);}finally{setBusy(false);}},[manager]);
 useEffect(()=>{load();const timer=setInterval(()=>load(true),10000);return()=>clearInterval(timer);},[load]);
 const current=claims.find(c=>c.claimId===selected);
 const shown=claims.filter(c=>(filter==="ALL"||c.status===filter)&&[c.description,c.claimId,c.category,c.employeeId].some(v=>String(v||"").toLowerCase().includes(search.toLowerCase())));
 const total=claims.reduce((s,c)=>s+(c.amountMinor||0),0),approved=claims.filter(c=>["APPROVED","PAID"].includes(c.status)),pending=claims.filter(c=>review.includes(c.status));
 const stats=[{name:manager?"Assigned claims":"Total submitted",value:claims.length,icon:FileText},{name:"Claim value",value:money(total),icon:ArrowUpRight},{name:manager?"Awaiting review":"Committed value",value:manager?pending.length:money(approved.reduce((s,c)=>s+c.amountMinor,0)),icon:CheckCircle2},{name:"Exceptions",value:pending.length,icon:AlertTriangle}];
 return <div className="fc-workspace"><Navbar/><main className="fc-work-main">
 <section className="fc-work-hero"><div><span className="fc-eyebrow">WORKSPACE / {manager?"REVIEW":"EXPENSES"}</span><h1>{manager?"Review queue":"Expense overview"}</h1><p>{manager?"Inspect evidence and resolve assigned exceptions.":"Welcome, "+(user?.name||"employee")+". Submit receipts and track verification from intake to financial commitment."}</p></div><div className="fc-work-actions"><button className="fc-btn fc-btn-secondary" onClick={load} disabled={busy}><RefreshCw size={16}/> Refresh</button>{!manager&&<button className="fc-btn fc-btn-primary" onClick={()=>{setCorrection(null);setOpen(true);}}><Plus size={18}/> New claim</button>}</div></section>
 <section className="fc-metrics">{stats.map(({name,value,icon:Icon})=><article className="fc-metric" key={name}><span>{name}<Icon size={18}/></span><strong>{busy?"—":value}</strong><small>Current workspace records</small></article>)}</section>
 <section className="fc-work-panel"><div className="fc-panel-head"><div><h2>{manager?"Assigned exceptions":"Your claims"}</h2><p>Actual recorded claims and verification outcomes.</p></div><div className="fc-work-actions"><label className="fc-search"><Search size={16}/><input placeholder="Search claims" value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Filter status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All statuses</option>{[...new Set(claims.map(c=>c.status))].map(s=><option key={s} value={s}>{label(s)}</option>)}</select></div></div>
 {error&&<p className="fc-work-error" role="alert">{error}</p>}{busy?<div className="fc-empty">Loading claims…</div>:shown.length===0?<div className="fc-empty"><FileText size={28}/><h3>No claims to display</h3><p>{manager?"Assigned exceptions will appear here.":"Submit a receipt to begin verification."}</p></div>:<div className="fc-table-scroll"><table className="fc-work-table"><thead><tr><th>Claim / purpose</th><th>Category</th><th>Expense date</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody>{shown.map(c=><tr key={c.claimId}><td><strong>{c.description}</strong><small>{manager?c.employeeId:c.claimId.slice(0,12)}</small></td><td>{c.category}</td><td>{String(c.expenseDate).slice(0,10)}</td><td className="fc-money">{money(c.amountMinor)}</td><td><span className={"fc-status "+(["APPROVED","PAID"].includes(c.status)?"ok":review.includes(c.status)?"warn":c.status==="REJECTED"?"bad":"neutral")}>{label(c.status)}</span></td><td><button className="fc-btn fc-btn-secondary" onClick={()=>setSelected(c.claimId)}>Details</button></td></tr>)}</tbody></table></div>}
 </section><section className="fc-work-panel fc-info-panel"><ShieldInfo/><div><h3>Evidence before approval</h3><p>Receipt extraction, duplicate detection, company policy and anomaly checks must precede a real ledger commitment. Review flags do not by themselves establish fraud.</p></div></section>
 </main>{open&&<SubmitClaimModal key={correction?.claimId||"new"} isOpen={open} correction={correction} onClose={()=>setOpen(false)} onClaimSubmitted={load}/>}<ClaimDetailsModal claim={current} isOpen={!!current} manager={manager} onClose={()=>setSelected(null)} onChanged={load} onCorrect={c=>{setSelected(null);setCorrection(c);setOpen(true);}}/></div>;
}
function ShieldInfo(){return <CheckCircle2 size={24}/>;}
