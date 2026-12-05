import assert from "node:assert/strict";
import { runCompatibilitySuite, runSuite } from "../modules/managers/premise-model.js";
// Read-only startup probes against the real app and configured databases.
// No fake accounts, claims, receipts, budgets, payments or secret logs.
export async function runDeploymentChecks(port){
  const origin="http://127.0.0.1:"+port;
  const get=(path,options={})=>fetch(origin+path,{...options,signal:AbortSignal.timeout(15000),redirect:"error"});
  const health=await get("/api/health");assert.equal(health.status,200);
  const body=await health.json();assert.equal(body.success,true);
  for(const k of ["mongodb","postgresql","redis"])assert.equal(body.databases[k],"connected");
  console.log("Deployment smoke PASS: MongoDB, PostgreSQL, Redis");
  for(const path of ["/api/manager/model/status","/api/manager/model/claims","/api/claims"]){
    const response=await get(path);assert.equal(response.status,401,path);
  }
  assert.equal((await get("/api/manager/model/test",{method:"POST"})).status,401);
  assert.equal((await get("/api/manager/model/status",{headers:{Authorization:"Bearer invalid-smoke-token"}})).status,401);
  assert.equal((await get("/internal/policies/active")).status,401);
  const policy=await get("/internal/policies/active",{headers:{Authorization:"Bearer "+process.env.INTERNAL_API_TOKEN}});
  assert.equal(policy.status,200);assert.ok(Array.isArray((await policy.json()).rules));
  console.log("Deployment smoke PASS: protected model and claim routes, invalid token, internal policy");
  const suite=runCompatibilitySuite();assert.equal(suite.passed,suite.total);assert.equal(suite.nativeVerified,false);
  console.log("Deployment smoke PASS: "+suite.passed+"/"+suite.total+" compatibility scenarios");
  if(process.env.PREMISE_NATIVE_ENABLED==="1"){
    const native=await runSuite();assert.equal(native.engine,"PREMISE_NATIVE");assert.equal(native.nativeVerified,true);assert.equal(native.passed,native.total);
    console.log("Deployment smoke PASS: "+native.passed+"/"+native.total+" NATIVE Premise scenarios in "+native.durationMs+" ms");
  }
}
