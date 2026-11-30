import {resolveDeterministicDecision} from "../services/decision/decisionResolver.js";
export function createCommitManagerApprovalProcessor({claimState,ledger}){
 return async(job)=>{
  const {claimId,managerId,action,reason}=job.data;
  const c=await claimState.getProcessingContext(claimId);
  if(["APPROVED","REJECTED"].includes(c.status)) return {claimId,status:c.status};
  if(!c.managerDecision||c.managerDecision.actor!==managerId||c.managerDecision.action!==action) throw new Error("Missing persisted manager authorization");
  if(!["NEEDS_REVIEW","POSSIBLE_DUPLICATE","FINANCIAL_CHECK"].includes(c.status)) throw new Error("Invalid review state");
  let state=c.status;
  const move=async(to,reason)=>{await claimState.transition({claimId,from:state,to,transitionKey:"claim:"+claimId+":manager:"+state+"-"+to,actor:managerId,reason});state=to;};
  if(action==="REJECT"){if(state==="FINANCIAL_CHECK")throw new Error("Cannot reject during commitment");await move("REJECTED",reason);return {claimId,status:state};}
  const s=c.stageResults||{};
  if(action!=="APPROVE"||!s.extraction?.ok||s.fraud?.verification?.verdict!=="NOT_DUPLICATE"||!["PASS","REVIEW_REQUIRED"].includes(s.policy?.outcome)||!s.anomaly||!s.audit)throw new Error("Hard verification requirements not met");
  if(state==="NEEDS_REVIEW")await move("FINANCIAL_CHECK",reason);
  if(state!=="FINANCIAL_CHECK")throw new Error("Cannot approve duplicate");
  const financial=await ledger.commitClaim({claimId,employeeId:c.employeeId,amountMinor:c.claimedAmountMinor,currency:c.currency,category:c.category,period:String(c.expenseDate).slice(0,7),idempotencyKey:"claim:"+claimId+":commit",policyVersion:{policyId:s.policy.policyId,version:s.policy.policyVersion}});
  await claimState.saveStageResult(claimId,"financial",financial);
  const decision=resolveDeterministicDecision({managerApproval:{action,managerId,reason},financial,policy:s.policy,extraction:s.extraction,verification:s.fraud.verification,anomaly:s.anomaly});
  await claimState.saveStageResult(claimId,"decision",decision);
  if(!["APPROVED","REJECTED"].includes(decision.outcome))throw new Error("Unknown financial result");
  await move(decision.outcome,decision.reasonCodes.join(", "));
  return {claimId,status:state};
 };
}
