import {test} from "node:test";
import assert from "node:assert/strict";
import {randomInt,randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createRequire} from "node:module";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
test("authenticated submission and real PostgreSQL commitment", {skip:process.env.RUN_INTEGRATION!=="1",timeout:120000},async()=>{
 const targets=["DATABASE_URL","MONGO_URI","REDIS_URL"].map(key=>new URL(process.env[key]));
 if(targets.some(target=>!["127.0.0.1","localhost","[::1]"].includes(target.hostname))||
    targets.slice(0,2).some(target=>!target.pathname.endsWith("_test")))throw new Error("Integration tests require loopback services and disposable _test databases");
 const realWorker=process.env.RUN_OCR_INTEGRATION==="1";
 const {default:app}=await import("../../src/app.js");
 const {default:pool}=await import("../../src/config/postgresql.js");
 const {default:redis}=await import("../../src/config/redis.js");
 const {default:connectMongoDB}=await import("../../src/config/mongodb.js");
 const {default:Claim}=await import("../../src/modules/claims/claim.model.js");
 const {initializeReceiptStorage}=await import("../../src/integrations/s3/storage.js");
 const {migrate}=await import("../../src/config/migrate.js");
 const {closeClaimQueue}=await import("../../src/integrations/bullmq/queue.js");
 const {default:mongoose}=await import("mongoose");
 const {createLedger}=await import("../../../packages/ledger/src/index.js");
 const {createClaimStateClient}=await import("../../../worker/src/services/claimStateClient.js");
 const {createReceiptStorageClient}=await import("../../../worker/src/integrations/s3Client.js");
 const {createProcessClaimProcessor}=await import("../../../worker/src/processors/processClaim.js");
 const policyEngine=await import("../../../packages/policy-engine/src/index.js");
 const {createAnomalyEngine}=await import("../../../packages/anomaly-engine/src/index.js");
 let server,worker,workerExit;
 try{
  await connectMongoDB();await Claim.init();await initializeReceiptStorage();await migrate();if(redis.status==="wait")await redis.connect();await redis.ping();
  server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  const base="http://127.0.0.1:"+server.address().port;
  if(realWorker){
   worker=spawn(process.execPath,["src/worker.js"],{
    cwd:fileURLToPath(new URL("../../../worker/",import.meta.url)),
    env:{...process.env,INTERNAL_API_URL:base+"/internal",AUDIT_RATE:"0",WORKER_CONCURRENCY:"1"},
    stdio:"inherit",windowsHide:true
   });
   workerExit=once(worker,"exit");
  }
  let token;
  const req=(path,method="GET",body,auth=true)=>fetch(base+path,{method,headers:{...(body&&!(body instanceof FormData)?{"Content-Type":"application/json"}:{}),...(auth&&token?{Authorization:"Bearer "+token}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  const suffix=randomUUID().slice(0,8),employeeId="TEST-"+suffix,email=employeeId+"@example.com",password="StrongTest123!";
  assert.equal((await req("/internal/policies/active")).status,401);
  const registered=await req("/api/auth/register","POST",{name:"Test Employee",email,password,employeeId});
  assert.equal(registered.status,201);
  assert.equal((await req("/api/auth/login","POST",{email,password})).status,403);
  const employee=(await registered.json()).user;
  const financeId="FIN-"+suffix,financeEmail=financeId+"@example.com",adminEmail="admin-"+suffix+"@example.com";
  const managerId="MGR-"+suffix,managerEmail=managerId+"@example.com";
  const finance=await req("/api/auth/register","POST",{name:"Test Finance",email:financeEmail,password,employeeId:financeId});
  assert.equal(finance.status,201);
  const financeUser=(await finance.json()).user;
  const manager=await req("/api/auth/register","POST",{name:"Test Manager",email:managerEmail,password,employeeId:managerId});
  assert.equal(manager.status,201);
  const managerUser=(await manager.json()).user;
  await pool.query(`INSERT INTO users(full_name,email,password_hash,employee_id,role,is_active)
    SELECT 'Test Administrator',$1,password_hash,$2,'admin',true FROM users WHERE id=$3`,
    [adminEmail,"ADMIN-"+suffix,employee.id]);
  const adminLogin=await req("/api/auth/login","POST",{email:adminEmail,password});
  assert.equal(adminLogin.status,200);
  token=(await adminLogin.json()).token;
  assert.equal((await req("/api/admin/users")).status,200);
  const found=await req("/api/admin/users?search="+encodeURIComponent(email)+"&state=inactive");assert.equal(found.status,200);assert.equal((await found.json()).items[0].id,employee.id);
  assert.equal((await req("/api/admin/users/"+managerUser.id,"PATCH",{active:true,role:"manager"})).status,200);
  assert.equal((await req("/api/admin/users/"+employee.id,"PATCH",{active:true,managerId})).status,200);
  assert.equal((await req("/api/admin/users/"+financeUser.id,"PATCH",{active:true,role:"finance_manager"})).status,200);
  const financeLogin=await req("/api/auth/login","POST",{email:financeEmail,password});
  assert.equal(financeLogin.status,200);
  const financeToken=(await financeLogin.json()).token;
  const managerLogin=await req("/api/auth/login","POST",{email:managerEmail,password});
  assert.equal(managerLogin.status,200);
  const managerToken=(await managerLogin.json()).token;
  const login=await req("/api/auth/login","POST",{email,password});assert.equal(login.status,200);token=(await login.json()).token;
  const employeeToken=token;
  assert.equal((await req("/api/admin/users")).status,403);
  const date=new Date().toISOString().slice(0,10),ledger=createLedger({pool});
  const amountMinor=realWorker?randomInt(30000,99000):50000;
  let image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII=","base64");
  if(realWorker){
   const sharp=createRequire(new URL("../../../worker/package.json",import.meta.url))("sharp");
   // The receipt is one rupee lower, so the real worker needs a manager exception.
   const lines=["Fixture Cafe "+employeeId,"Invoice Date: "+date,"Grand Total INR "+((amountMinor-100)/100).toFixed(2)];
   const text=lines.map((line,index)=>`<text x="45" y="${80+index*80}">${line}</text>`).join("");
   image=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="340"><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" font-size="44">${text}</g></svg>`)).png().toBuffer();
  }
  const form=new FormData();form.append("file",new Blob([image],{type:"image/png"}),"test.png");
  const upload=await req("/api/receipts/upload","POST",form);assert.equal(upload.status,201);const key=(await upload.json()).data.receiptKey;
  const created=await req("/api/claims","POST",{category:"Food",description:"Test expense",expenseDate:date,amount:amountMinor/100,receiptKey:key,currency:"INR"});assert.equal(created.status,201);
  const id=(await created.json()).claim.claimId;
  const submission=await req("/api/claims/"+id+"/submit","POST");assert.equal(submission.status,202);
  assert.equal((await submission.json()).claim.status,"QUEUED");
  const state=createClaimStateClient({internalApiUrl:base+"/internal",internalApiToken:process.env.INTERNAL_API_TOKEN});
  const processClaim=createProcessClaimProcessor({claimState:state,storage:createReceiptStorageClient({internalApiUrl:base+"/internal",internalApiToken:process.env.INTERNAL_API_TOKEN}),fraudEngine:{screen:async()=>({dhash:"1234567812345678",candidates:[]}),verify:async()=>({verdict:"NOT_DUPLICATE"})},receiptAi:{extract:async()=>({ok:true,data:{merchant:"Fixture merchant",transactionDate:date,currency:"INR",totalMinor:50000}}),summarize:async()=>({text:"Test evidence"})},policyEngine,anomalyEngine:createAnomalyEngine({config:{k:5}}),ledger,auditRate:0,auditSecret:"test-only"});
  async function expectClaim(claimId,status,revision=0,reviewPending=false){
   if(!realWorker){assert.equal((await processClaim({data:{claimId,revision}})).status,status);return;}
   const deadline=Date.now()+40000;
   let claim;
   while(Date.now()<deadline){
    if(worker.exitCode!==null||worker.signalCode!==null)throw new Error("OCR worker exited before processing the claim");
    const response=await req("/api/claims/"+claimId);
    assert.equal(response.status,200);
    claim=(await response.json()).claim;
    if(claim.status===status)return;
    if(["APPROVED","REJECTED","NEEDS_CORRECTION","NEEDS_REVIEW","POSSIBLE_DUPLICATE"].includes(claim.status)&&!(reviewPending&&["NEEDS_REVIEW","POSSIBLE_DUPLICATE"].includes(claim.status)))break;
    await delay(250);
   }
   assert.equal(claim?.status,status,claim?.transitions?.at(-1)?.reason||claim?.failures?.at(-1)?.message);
  }
  let budgetRejectionRevision=0;
  if(realWorker){
   await expectClaim(id,"NEEDS_CORRECTION");
   token=managerToken;
   const review=await req("/api/manager/claims");
   assert.equal(review.status,200);
   assert.ok((await review.json()).claims.some(claim=>claim.claimId===id));
   const override=await req("/api/manager/claims/"+id+"/decision","POST",{
    action:"APPROVE_RECEIPT_MISMATCH",reason:"Documented amount correction for integration test",
   });
   assert.equal(override.status,202);
   budgetRejectionRevision=(await override.json()).claim.revision;
   assert.equal(budgetRejectionRevision,1);
   token=employeeToken;
  }
  await expectClaim(id,"REJECTED",budgetRejectionRevision);
  const rejected=await req("/api/claims/"+id);
  assert.equal((await rejected.json()).claim.stageResults.financial.status,"NO_BUDGET");
  assert.equal((await req("/api/claims/"+id+"/submit","POST")).status,409);
  token=financeToken;
  assert.equal((await req("/api/finance/budgets","POST",{employeeId,period:date.slice(0,7),limitMinor:100000})).status,201);
  token=employeeToken;
  const retry=await req("/api/claims/"+id+"/submit","POST");
  assert.equal(retry.status,202);
  const retryRevision=budgetRejectionRevision+1;
  assert.equal((await retry.json()).claim.revision,retryRevision);
  await expectClaim(id,"APPROVED",retryRevision);
  const result=await pool.query("SELECT amount_minor FROM ledger_entries WHERE claim_id=$1",[id]);assert.equal(Number(result.rows[0].amount_minor),amountMinor);
  const balance=await pool.query("SELECT spent_minor FROM budgets WHERE employee_id=$1",[employeeId]);assert.equal(Number(balance.rows[0].spent_minor),amountMinor);
  const audit=await pool.query("SELECT 1 FROM audit_events WHERE claim_id=$1 AND action='CLAIM_COMMITTED'",[id]);assert.equal(audit.rowCount,1);
  await processClaim({data:{claimId:id,revision:0}});assert.equal((await pool.query("SELECT 1 FROM ledger_entries WHERE claim_id=$1",[id])).rowCount,1);
  const duplicate=await req("/api/claims","POST",{category:"Food",description:"Duplicate",expenseDate:date,amount:amountMinor/100,receiptKey:key,currency:"INR"});const dup=(await duplicate.json()).claim.claimId;await req("/api/claims/"+dup+"/submit","POST");await expectClaim(dup,"POSSIBLE_DUPLICATE");
  assert.equal((await pool.query("SELECT 1 FROM ledger_entries WHERE claim_id=$1",[dup])).rowCount,0);
  // Review rejection uses the real duplicate generated by the pipeline.
  if(realWorker){
    token=managerToken;
    const all=await req("/api/manager/claims?scope=all");assert.equal(all.status,200);
    const list=(await all.json()).claims;assert.ok(list.some(c=>c.claimId===id&&c.status==="APPROVED"));
    assert.ok(list.some(c=>c.claimId===dup&&c.status==="POSSIBLE_DUPLICATE"));
    const original=await req("/api/receipts/"+encodeURIComponent(key));assert.equal(original.status,200);
    assert.equal((await req("/api/manager/claims/"+dup+"/decision","POST",{action:"APPROVE",reason:"Must not approve exact duplicates"})).status,409);
    assert.equal((await req("/api/manager/claims/"+dup+"/decision","POST",{action:"REJECT",reason:"Confirmed duplicate test receipt"})).status,202);
    token=employeeToken;await expectClaim(dup,"REJECTED",0,true);
    assert.equal((await pool.query("SELECT 1 FROM ledger_entries WHERE claim_id=$1",[dup])).rowCount,0);
    // A disposable review fixture exercises real manager authorization, queue and ledger.
    const originalClaim=await Claim.findOne({claimId:id}).lean();
    const verifiedStages={...originalClaim.stageResults};delete verifiedStages.financial;delete verifiedStages.decision;delete verifiedStages.summary;
    const manualId=randomUUID();
    await pool.query("UPDATE budgets SET limit_minor=$1 WHERE employee_id=$2 AND period=$3",[amountMinor*3,employeeId,date.slice(0,7)]);
    await Claim.create({claimId:manualId,employeeId,category:"Food",description:"Manual approval test fixture",expenseDate:date,amount:amountMinor/100,amountMinor,currency:"INR",receiptKey:key,status:"NEEDS_REVIEW",stageResults:{...verifiedStages,audit:{selected:true,rate:100}},revision:0});
    token=employeeToken;assert.equal((await req("/api/manager/claims/"+manualId+"/decision","POST",{action:"APPROVE",reason:"Unauthorized employee test"})).status,403);
    token=managerToken;assert.equal((await req("/api/manager/claims/"+manualId+"/decision","POST",{action:"APPROVE",reason:"Verified review fixture approval"})).status,202);
    token=employeeToken;await expectClaim(manualId,"APPROVED",0,true);
    assert.equal((await pool.query("SELECT 1 FROM ledger_entries WHERE claim_id=$1",[manualId])).rowCount,1);
    console.log("Integration PASS: manager all claims, receipt access, exact duplicate reject and manual approval via real worker");
  }
  token=financeToken;
  const paymentReference="TEST-REF-"+suffix;
  const settlement="/api/finance/reimbursements/"+id+"/settle";
  assert.equal((await req(settlement,"POST",{paymentReference})).status,200);
  assert.equal((await req(settlement,"POST",{paymentReference})).status,200);
  assert.equal((await pool.query("SELECT 1 FROM reimbursements WHERE claim_id=$1",[id])).rowCount,1);
  token=employeeToken;
  const paid=await req("/api/claims/"+id);
  assert.equal(paid.status,200);
  assert.equal((await paid.json()).claim.status,"PAID");
 }finally{if(worker){worker.kill();await workerExit;}if(server)await new Promise(resolve=>server.close(resolve));await closeClaimQueue();redis.disconnect();await mongoose.disconnect();await pool.end();}
});
