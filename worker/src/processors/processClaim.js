import { createHash, createHmac } from "node:crypto";
import { resolveDeterministicDecision } from "../services/decision/decisionResolver.js";

function requiresMissingReceiptFact(condition, missingFacts) {
 if(condition.all) return condition.all.some(child=>requiresMissingReceiptFact(child,missingFacts));
 if(condition.any) return condition.any.some(child=>requiresMissingReceiptFact(child,missingFacts));
 if(condition.not) return requiresMissingReceiptFact(condition.not,missingFacts);
 return missingFacts.includes(condition.field);
}

export function createProcessClaimProcessor({claimState,storage,fraudEngine,receiptAi,policyEngine,anomalyEngine,ledger,auditSecret=process.env.INTERNAL_API_TOKEN,auditRate=Number(process.env.AUDIT_RATE||5)}) {
 return async function processClaimJob(job) {
  if(!policyEngine?.evaluatePolicy||!policyEngine?.validatePolicy||!anomalyEngine?.score||!ledger?.commitClaim||!auditSecret||!Number.isFinite(auditRate)||auditRate<0||auditRate>100) throw new Error("Required verification dependencies or audit configuration missing");
  const {claimId}=job.data;
  const c=await claimState.getProcessingContext(claimId);
  const revision=c.revision||0;
  if((job.data.revision||0)!==revision)return {claimId,status:c.status,skipped:true};
  let state=c.status;
  const stages=c.stageResults||{};
  const save=async(stage,result)=>{await claimState.saveStageResult(claimId,stage,result,revision);stages[stage]=result;};
  const move=async(to,reason)=>{await claimState.transition({claimId,from:state,to,revision,transitionKey:"claim:"+claimId+":"+revision+":"+state+"-"+to,reason,actor:"SYSTEM"});state=to;};
  const done=()=>({claimId,status:state});
  if(!["QUEUED","SCREENING","PARSING","POLICY_CHECK","ANOMALY_CHECK","FINANCIAL_CHECK"].includes(state)||c.managerDecision) return {...done(),skipped:true};
  if(state==="QUEUED") await move("SCREENING");
  if(state==="SCREENING"){
   const receipt=await storage.getObject(c.receipt.objectKey);
   const sha256=createHash("sha256").update(receipt.bytes).digest("hex");
   const reservation=await claimState.reserveFingerprint(claimId,sha256,revision);
   if(!reservation.reserved){
    await save("fraud",{verification:{verdict:"CONFIRMED_DUPLICATE",matchedClaimId:reservation.matchedClaimId}});
    await move("POSSIBLE_DUPLICATE","Exact receipt already reserved");return done();
   }
   let screen;
   try{screen=await fraudEngine.screen({claimId,...receipt});}catch(e){throw new Error("Receipt screening failed: "+e.message);}
   // Persistent reservation, not a stale Redis cache, is authoritative for exact matches.
   screen.exactDuplicateOf=null;
   await save("fraud",{screen});
   await move("PARSING");
  }
  if(state==="PARSING"){
   const receipt=await storage.getObject(c.receipt.objectKey);
   const extraction=stages.extraction?.ok?stages.extraction:await receiptAi.extract({claimId,...receipt});
   await save("extraction",extraction);
   if(!extraction.ok){
    if(extraction.retryable) throw new Error("Receipt extraction unavailable");
    await move("NEEDS_CORRECTION","Receipt extraction invalid");return done();
   }
   const data=extraction.data;
   if(data.currency!==c.currency||data.totalMinor!==c.claimedAmountMinor||data.transactionDate.slice(0,10)!==String(c.expenseDate).slice(0,10)){
    await move("NEEDS_CORRECTION","Receipt amount, currency or date differs from claim");return done();
   }
   const screen=stages.fraud.screen;
   const clearance=c.duplicateClearance?.revision===revision?c.duplicateClearance:null;
   const clearedIds=new Set(clearance?.matchedClaimIds||[clearance?.matchedClaimId].filter(Boolean));
   const candidates=(screen.candidates||[]).filter(candidate=>!clearedIds.has(candidate.claimId));
   let verification=await fraudEngine.verify({claimId,screen:{...screen,candidates},extraction:data,lookup:claimState});
   const semantic=await claimState.reserveSemantic(claimId,revision);
   if(!semantic.reserved&&!clearedIds.has(semantic.matchedClaimId)&&verification.verdict==="NOT_DUPLICATE")verification={verdict:"NEEDS_REVIEW",matchedClaimId:semantic.matchedClaimId,reason:"Matching normalized receipt details"};
   if(clearance)verification={...verification,review:clearance};
   await save("fraud",{screen,verification});
   if(verification.verdict!=="NOT_DUPLICATE"){await move("POSSIBLE_DUPLICATE",verification.verdict);return done();}
   await move("POLICY_CHECK");
  }
  if(state==="POLICY_CHECK"){
   const policy=await claimState.getActivePolicy();
   const valid=policyEngine.validatePolicy(policy);
   if(!valid.ok) throw new Error("Invalid active policy");
   const missingFacts=stages.extraction.data.missingFacts||[];
   if(policy.rules.some(rule=>requiresMissingReceiptFact(rule.condition,missingFacts))){
    await move("NEEDS_CORRECTION","Receipt OCR could not verify every field required by policy");return done();
   }
   const result=policyEngine.evaluatePolicy({policy,facts:{claim:{category:c.category,claimedAmountMinor:c.claimedAmountMinor,employeeRole:c.employeeRole,businessPurpose:c.businessPurpose},receipt:stages.extraction.data,now:new Date().toISOString()}});
   await save("policy",result);
   if(result.outcome==="BLOCKED"){await move("REJECTED",result.violations.map(v=>v.code).join(", "));return done();}
   await move("ANOMALY_CHECK");
  }
  if(state==="ANOMALY_CHECK"){
   const history=await claimState.getApprovedExpenses({category:c.category,limit:100});
   const anomaly=anomalyEngine.score({history,candidate:{employeeId:c.employeeId,category:c.category,amountMinor:c.claimedAmountMinor,transactionDate:stages.extraction.data.transactionDate},now:new Date().toISOString()});
   await save("anomaly",anomaly);
   const audit=stages.audit||{selected:createHmac("sha256",auditSecret).update(claimId).digest().readUInt32BE(0)/4294967296*100<auditRate,rate:auditRate};
   await save("audit",audit);
   if(stages.policy.outcome==="REVIEW_REQUIRED"||anomaly.flagged||audit.selected||!stages.fraud.screen.dhash){
    await move("NEEDS_REVIEW",[stages.policy.outcome,anomaly.flagged?"ANOMALY_FLAGGED":"",audit.selected?"RANDOM_AUDIT":"",!stages.fraud.screen.dhash?"NO_VISUAL_HASH":""].filter(Boolean).join(", "));return done();
   }
   await move("FINANCIAL_CHECK");
  }
  if(state==="FINANCIAL_CHECK"){
   if(!stages.extraction?.ok||stages.fraud?.verification?.verdict!=="NOT_DUPLICATE"||stages.policy?.outcome!=="PASS"||!stages.anomaly||stages.anomaly.flagged||stages.audit?.selected!==false) throw new Error("Financial stage lacks verified evidence");
   const financial=await ledger.commitClaim({claimId,employeeId:c.employeeId,amountMinor:c.claimedAmountMinor,currency:c.currency,category:c.category,period:String(c.expenseDate).slice(0,7),idempotencyKey:"claim:"+claimId+":commit",policyVersion:{policyId:stages.policy.policyId,version:stages.policy.policyVersion}});
   await save("financial",financial);
   const decision=resolveDeterministicDecision({extraction:stages.extraction,verification:stages.fraud.verification,policy:stages.policy,anomaly:stages.anomaly,financial});
   await save("decision",decision);
   if(!["APPROVED","REJECTED"].includes(decision.outcome)) throw new Error("Unknown financial result");
   try{await save("summary",await receiptAi.summarize({claimId,decision,violations:stages.policy.violations,anomaly:stages.anomaly}));}catch{}
   await move(decision.outcome,decision.reasonCodes.join(", "));
  }
  return done();
 };
}
