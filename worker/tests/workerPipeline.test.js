import {test} from "node:test";
import assert from "node:assert/strict";
import {createProcessClaimProcessor} from "../src/processors/processClaim.js";
import {createCommitManagerApprovalProcessor} from "../src/processors/commitManagerApproval.js";
import * as policyEngine from "../../packages/policy-engine/src/index.js";
import {createAnomalyEngine} from "../../packages/anomaly-engine/src/index.js";
function fixture({amount=50000,extracted=50000,budget=100000,auditRate=0,duplicate=false,extractFailure=false}={}){
 const date=new Date().toISOString().slice(0,10);
 const c={claimId:"claim-1",employeeId:"EMP-1",employeeRole:"employee",category:"Food",claimedAmountMinor:amount,currency:"INR",businessPurpose:"Client meal",expenseDate:date,receipt:{objectKey:"receipt"},status:"QUEUED",revision:0,stageResults:{}};
 const transitions=[],commits=[];
 let failAfterCommit=false;
 const claimState={
  getProcessingContext:async()=>structuredClone(c),
  reserveSemantic:async()=>({reserved:true}),
  reserveFingerprint:async()=>duplicate?{reserved:false,matchedClaimId:"other"}:{reserved:true},
  transition:async({from,to})=>{assert.equal(c.status,from);c.status=to;transitions.push(to);},
  saveStageResult:async(_id,stage,data)=>{if(failAfterCommit&&stage==="financial"){failAfterCommit=false;throw Error("state service unavailable");}c.stageResults[stage]=structuredClone(data);},
  getActivePolicy:async()=>({policyId:"p",version:1,name:"Test policy",status:"ACTIVE",rules:[{ruleId:"amount",code:"AMOUNT_MISMATCH",description:"Receipt total matches",severity:"BLOCKING",dependsOn:[],condition:{field:"derived.claimedMatchesReceipt",op:"eq",value:true}}]}),
  getApprovedExpenses:async()=>[]
 };
 const ledger={commitClaim:async input=>{const previous=commits.find(x=>x.idempotencyKey===input.idempotencyKey);if(previous)return {status:"ALREADY_COMMITTED",ledgerEntryId:"real-test-entry"};if(input.amountMinor>budget)return {status:"INSUFFICIENT_BUDGET"};commits.push(input);return {status:"COMMITTED",ledgerEntryId:"real-test-entry"};}};
 const deps={claimState,storage:{getObject:async()=>({bytes:Buffer.from("receipt"),contentType:"image/png"})},fraudEngine:{screen:async()=>({dhash:"1234567812345678",candidates:[]}),verify:async()=>({verdict:"NOT_DUPLICATE"})},receiptAi:{extract:async()=>extractFailure?{ok:false,retryable:true,message:"unavailable"}:{ok:true,data:{merchant:"Test merchant",transactionDate:date,currency:"INR",totalMinor:extracted}},summarize:async()=>({text:"Explanation only"})},policyEngine,anomalyEngine:createAnomalyEngine({config:{k:5}}),ledger,auditRate,auditSecret:"test-only-secret"};
 return {c,commits,transitions,deps,run:()=>createProcessClaimProcessor(deps)({data:{claimId:c.claimId,revision:0}}),manager:createCommitManagerApprovalProcessor(deps),failOnce:()=>{failAfterCommit=true;}};
}
test("verified claim commits and approves only once",async()=>{const f=fixture();assert.equal((await f.run()).status,"APPROVED");assert.equal(f.commits.length,1);await f.run();assert.equal(f.commits.length,1);});
test("insufficient budget never approves",async()=>{const f=fixture({budget:100});assert.equal((await f.run()).status,"REJECTED");assert.equal(f.commits.length,0);});
test("exact duplicates cannot reach ledger",async()=>{const f=fixture({duplicate:true});assert.equal((await f.run()).status,"POSSIBLE_DUPLICATE");assert.equal(f.commits.length,0);});
test("clearing one candidate leaves independent duplicate evidence in review",async()=>{
 const f=fixture();
 f.c.duplicateClearance={revision:0,matchedClaimId:"reviewed"};
 f.deps.fraudEngine.screen=async()=>({dhash:"1234567812345678",candidates:[{claimId:"reviewed"},{claimId:"other"}]});
 f.deps.fraudEngine.verify=async({screen})=>{
  assert.deepEqual(screen.candidates,[{claimId:"other"}]);
  return {verdict:"NEEDS_REVIEW",matchedClaimId:"other"};
 };
 assert.equal((await f.run()).status,"POSSIBLE_DUPLICATE");
 assert.equal(f.c.stageResults.fraud.verification.matchedClaimId,"other");
 assert.equal(f.commits.length,0);
});
test("a cleared visual match cannot hide a separate semantic match",async()=>{
 const f=fixture();
 f.c.duplicateClearance={revision:0,matchedClaimIds:["reviewed"]};
 f.deps.claimState.reserveSemantic=async()=>({reserved:false,matchedClaimId:"semantic"});
 assert.equal((await f.run()).status,"POSSIBLE_DUPLICATE");
 assert.equal(f.c.stageResults.fraud.verification.matchedClaimId,"semantic");
 assert.equal(f.commits.length,0);
});
test("receipt mismatch requires correction",async()=>{const f=fixture({extracted:1});assert.equal((await f.run()).status,"NEEDS_CORRECTION");assert.equal(f.commits.length,0);});
test("emergency receipt exception resumes checks before committing",async()=>{
 const f=fixture({extracted:1});
 await f.run();
 f.c.status="PARSING";
 f.c.receiptMismatchOverride={revision:0,actor:"MANAGER",reason:"Verified alternate evidence"};
 assert.equal((await f.run()).status,"APPROVED");
 assert.equal(f.c.stageResults.fraud.verification.verdict,"NOT_DUPLICATE");
 assert.equal(f.commits[0].amountMinor,50000);
});
test("emergency receipt exception still requires sufficient budget",async()=>{
 const f=fixture({extracted:1,budget:100});
 f.c.receiptMismatchOverride={revision:0,actor:"MANAGER",reason:"Verified alternate evidence"};
 assert.equal((await f.run()).status,"REJECTED");
 assert.equal(f.c.stageResults.financial.status,"INSUFFICIENT_BUDGET");
 assert.equal(f.commits.length,0);
});
test("a policy that needs unreadable OCR evidence cannot reach the ledger",async()=>{
 const f=fixture();
 const extract=f.deps.receiptAi.extract;
 f.deps.receiptAi.extract=async()=>{
  const result=await extract();
  return {...result,data:{...result.data,missingFacts:["receipt.lineItemCount"]}};
 };
 const getPolicy=f.deps.claimState.getActivePolicy;
 f.deps.claimState.getActivePolicy=async()=>{
  const policy=await getPolicy();
  policy.rules[0].condition={all:[{not:{field:"receipt.lineItemCount",op:"exists"}}]};
  return policy;
 };
 assert.equal((await f.run()).status,"NEEDS_CORRECTION");
 assert.equal(f.commits.length,0);
});
test("audit requires manager decision before any financial commitment",async()=>{const f=fixture({auditRate:100});assert.equal((await f.run()).status,"NEEDS_REVIEW");assert.equal(f.commits.length,0);f.c.managerDecision={action:"APPROVE",actor:"manager-1",reason:"Receipt verified"};assert.equal((await f.manager({data:{claimId:f.c.claimId,managerId:"manager-1",action:"APPROVE",reason:"Receipt verified"}})).status,"APPROVED");assert.equal(f.commits.length,1);});
test("missing real dependencies fail closed",async()=>{const f=fixture();delete f.deps.ledger;await assert.rejects(f.run,/dependencies/);assert.equal(f.commits.length,0);});
test("retryable extraction failure stays in parsing and never commits",async()=>{const f=fixture({extractFailure:true});await assert.rejects(f.run,/unavailable/);assert.equal(f.c.status,"PARSING");assert.equal(f.commits.length,0);});
test("recovery after ledger commitment uses the same idempotency key",async()=>{const f=fixture();f.failOnce();await assert.rejects(f.run,/state service/);assert.equal(f.c.status,"FINANCIAL_CHECK");assert.equal(f.commits.length,1);assert.equal((await f.run()).status,"APPROVED");assert.equal(f.commits.length,1);});
test("manager cannot authorize a duplicate claim",async()=>{const f=fixture({duplicate:true});await f.run();f.c.managerDecision={action:"APPROVE",actor:"manager-1"};await assert.rejects(()=>f.manager({data:{claimId:f.c.claimId,managerId:"manager-1",action:"APPROVE",reason:"Override"}}),/requirements/);assert.equal(f.commits.length,0);});
