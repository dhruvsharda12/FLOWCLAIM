import React,{useState} from "react";
import {X} from "lucide-react";
import {apiRequest} from "../../services/api";
import "./ClaimDetailsModal.css";
export default function ClaimDetailsModal({claim,isOpen,onClose,manager,onChanged}){
 const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 if(!isOpen||!claim)return null;
 const s=claim.stageResults||{};
 const entries=[["Receipt extraction",s.extraction?s.extraction.ok?"Extracted successfully":"Extraction failed":"Pending"],["Duplicate verification",s.fraud?.verification?.verdict||"Pending"],["Policy",s.policy?.outcome||"Pending"],["Anomaly",s.anomaly?s.anomaly.status+" · "+s.anomaly.score:"Pending"],["Audit",s.audit?s.audit.selected?"Selected for review":"Not selected":"Pending"],["Financial commitment",claim.ledgerTxId||"Not committed"]];
 async function decide(action){setBusy(true);setError("");try{await apiRequest("/manager/claims/"+encodeURIComponent(claim.claimId)+"/decision",{method:"POST",body:JSON.stringify({action,reason})});setReason("");await onChanged();onClose();}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <div className="fc-modal-overlay"><section role="dialog" aria-modal="true" aria-label="Claim evidence" className="fc-modal-card fc-claim-form"><div className="fc-modal-header"><div><h2>Claim evidence</h2><p>{claim.description} · {claim.status.replaceAll("_"," ")}</p></div><button className="fc-btn fc-btn-secondary" aria-label="Close" onClick={()=>{setReason("");setError("");onClose();}}><X size={18}/></button></div><div className="fc-detail-list">{entries.map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
 {s.extraction?.ok&&<div className="fc-detail-list"><div><span>Extracted merchant</span><strong>{s.extraction.data.merchant}</strong></div><div><span>Receipt amount</span><strong>₹{(s.extraction.data.totalMinor/100).toFixed(2)}</strong></div></div>}
 {s.policy?.violations?.length>0&&<div><h3>Policy findings</h3>{s.policy.violations.map(v=><p key={v.code}>{v.code}: {v.description}</p>)}</div>}
 <h3>Transition history</h3><div className="fc-detail-list">{(claim.transitions||[]).map((t,i)=><div key={i}><span>{t.from} → {t.to}</span><strong>{t.reason||t.actor}</strong></div>)}</div>
 {error&&<p className="fc-work-error" role="alert">{error}</p>}{manager&&<form onSubmit={e=>e.preventDefault()}><label>Review justification<textarea minLength={5} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="fc-work-actions"><button className="fc-btn fc-btn-danger" disabled={busy||reason.trim().length<5} onClick={()=>decide("REJECT")}>Reject</button><button className="fc-btn fc-btn-primary" disabled={busy||reason.trim().length<5||claim.status!=="NEEDS_REVIEW"} onClick={()=>decide("APPROVE")}>Authorize commitment</button></div></form>}</section></div>;
}
