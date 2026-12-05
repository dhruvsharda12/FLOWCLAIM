import test from "node:test";
import assert from "node:assert/strict";
import role from "../../src/middleware/roleMiddleware.js";
test("model role middleware rejects unauthenticated and all non-manager roles",()=>{
 const guard=role("manager");
 for(const user of [undefined,{role:"employee"},{role:"finance_manager"},{role:"admin"}]){
  let status=0,next=false;const res={status(n){status=n;return this},json(){}};
  guard({user},res,()=>{next=true});
  assert.equal(status,user?403:401);assert.equal(next,false);
 }
 let next=false;guard({user:{role:"manager"}},{},()=>{next=true});assert.equal(next,true);
});
