import test from "node:test";
import assert from "node:assert/strict";
import {CASES,clean,encodeEvidence,reference,normalizeClaim,runSuite,NATIVE_MODEL} from "../../src/modules/managers/premise-model.js";
test("all fixed fixtures and precedence",()=>{for(const c of CASES)assert.equal(reference(c.facts),c.expected,c.name)});
test("unknown evidence never authorizes a ledger",()=>{assert.equal(reference(normalizeClaim({})),"INCOMPLETE");assert.equal(reference({...clean,audit:"UNKNOWN"}),"INCOMPLETE")});
test("arbitrary interpreter input is rejected",()=>{assert.throws(()=>encodeEvidence({...clean,policy:'(bye)'}));assert.throws(()=>encodeEvidence({...clean,source:'(bye)'}))});
test("model delimiters balanced",()=>{let depth=0;for(const c of NATIVE_MODEL){if(c==="(")depth++;if(c===")")depth--;assert.ok(depth>=0)}assert.equal(depth,0)});
test("real native Premise suite", {skip:process.env.TEST_PREMISE_NATIVE!=="1"}, async()=>{const r=await runSuite();assert.equal(r.engine,"PREMISE_NATIVE");assert.equal(r.passed,r.total,JSON.stringify(r.cases));});
