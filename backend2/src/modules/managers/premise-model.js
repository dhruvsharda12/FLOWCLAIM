import { spawn } from "node:child_process";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, isAbsolute } from "node:path";
import { tmpdir } from "node:os";

export const MODEL_VERSION = "flowclaim-premise-1";
// No submitted claim text or source code ever enters the interpreter.
export const FIELDS = Object.freeze(["extraction","duplicate","policy","anomaly","audit","visual","financial"]);
export const STATES = Object.freeze({
  extraction:["UNKNOWN","INVALID","OK"], duplicate:["UNKNOWN","CONFIRMED","SUSPECTED","CLEAR"],
  policy:["UNKNOWN","BLOCKED","REVIEW","PASS"], anomaly:["UNKNOWN","FLAGGED","CLEAR"],
  audit:["UNKNOWN","SELECTED","CLEAR"], visual:["UNKNOWN","MISSING","OK"],
  financial:["UNKNOWN","INSUFFICIENT","COMMITTED"]
});
export const clean = Object.freeze({extraction:"OK",duplicate:"CLEAR",policy:"PASS",anomaly:"CLEAR",audit:"CLEAR",visual:"OK",financial:"UNKNOWN"});
export function normalizeClaim(claim) {
  const s=claim.stageResults || {};
  const e=s.extraction, d=s.fraud?.verification?.verdict, p=s.policy?.outcome;
  return {
    extraction:e?.ok===true?"OK":e?.ok===false?"INVALID":"UNKNOWN",
    duplicate:({CONFIRMED_DUPLICATE:"CONFIRMED",NEEDS_REVIEW:"SUSPECTED",NOT_DUPLICATE:"CLEAR"})[d]||"UNKNOWN",
    policy:({BLOCKED:"BLOCKED",REVIEW_REQUIRED:"REVIEW",PASS:"PASS"})[p]||"UNKNOWN",
    anomaly:s.anomaly?.flagged===true?"FLAGGED":s.anomaly?.flagged===false?"CLEAR":"UNKNOWN",
    audit:s.audit?.selected===true?"SELECTED":s.audit?.selected===false?"CLEAR":"UNKNOWN",
    visual:s.fraud?.screen?.dhash?"OK":s.fraud?.screen?"MISSING":"UNKNOWN",
    financial:["COMMITTED","ALREADY_COMMITTED"].includes(s.financial?.status)?"COMMITTED":["NO_BUDGET","INSUFFICIENT_BUDGET"].includes(s.financial?.status)?"INSUFFICIENT":"UNKNOWN"
  };
}
export function encodeEvidence(facts){
  if (!facts || typeof facts!=="object" || Object.keys(facts).length!==FIELDS.length) throw Error("Invalid evidence");
  return FIELDS.map(k=>{const n=STATES[k].indexOf(facts[k]);if(n<0)throw Error("Invalid evidence");return n;});
}
export function reference(f){
  encodeEvidence(f);
  if(f.duplicate==="CONFIRMED")return "POSSIBLE_DUPLICATE";
  if(f.extraction==="INVALID")return "NEEDS_CORRECTION";
  if(f.duplicate==="SUSPECTED")return "POSSIBLE_DUPLICATE";
  if(f.policy==="BLOCKED")return "REJECTED_POLICY";
  if(f.extraction!=="OK"||f.duplicate!=="CLEAR"||f.policy==="UNKNOWN")return "INCOMPLETE";
  if(f.policy==="REVIEW"||f.anomaly==="FLAGGED"||f.audit==="SELECTED"||f.visual==="MISSING")return "NEEDS_REVIEW";
  if(f.anomaly!=="CLEAR"||f.audit!=="CLEAR"||f.visual!=="OK")return "INCOMPLETE";
  if(f.financial==="INSUFFICIENT")return "REJECTED_BUDGET";
  if(f.financial==="COMMITTED")return "LEDGER_COMMITTED";
  return "READY_FOR_LEDGER";
}
// Native Premise model. Its entire source is static except validated small integer facts.
// Unlike the comparison implementation, this code is evaluated by the Premise process.
export const NATIVE_MODEL = `(function fcEvaluate {?e ?d ?p ?a ?r ?v ?f}
 (if (= ?d 1) "FCMODEL_POSSIBLE_DUPLICATE" else
 (if (= ?e 1) "FCMODEL_NEEDS_CORRECTION" else
 (if (= ?d 2) "FCMODEL_POSSIBLE_DUPLICATE" else
 (if (= ?p 1) "FCMODEL_REJECTED_POLICY" else
 (if (or (/= ?e 2) (/= ?d 3) (= ?p 0)) "FCMODEL_INCOMPLETE" else
 (if (or (= ?p 2) (= ?a 1) (= ?r 1) (= ?v 1)) "FCMODEL_NEEDS_REVIEW" else
 (if (or (/= ?a 2) (/= ?r 2) (/= ?v 2)) "FCMODEL_INCOMPLETE" else
 (if (= ?f 1) "FCMODEL_REJECTED_BUDGET" else
 (if (= ?f 2) "FCMODEL_LEDGER_COMMITTED" else "FCMODEL_READY_FOR_LEDGER"))))))))))`;
export const CASES = [
 ["Clean evidence",{}, "READY_FOR_LEDGER"],
 ["Exact duplicate",{duplicate:"CONFIRMED",extraction:"UNKNOWN",policy:"UNKNOWN"},"POSSIBLE_DUPLICATE"],
 ["Unreadable receipt",{extraction:"INVALID"},"NEEDS_CORRECTION"],
 ["Suspected duplicate",{duplicate:"SUSPECTED"},"POSSIBLE_DUPLICATE"],
 ["Blocking policy",{policy:"BLOCKED"},"REJECTED_POLICY"],
 ["Review policy",{policy:"REVIEW"},"NEEDS_REVIEW"],
 ["Anomaly",{anomaly:"FLAGGED"},"NEEDS_REVIEW"],
 ["Random audit",{audit:"SELECTED"},"NEEDS_REVIEW"],
 ["No visual hash",{visual:"MISSING"},"NEEDS_REVIEW"],
 ["Missing OCR",{extraction:"UNKNOWN"},"INCOMPLETE"],
 ["Missing anomaly",{anomaly:"UNKNOWN"},"INCOMPLETE"],
 ["Insufficient budget",{financial:"INSUFFICIENT"},"REJECTED_BUDGET"],
 ["Committed ledger",{financial:"COMMITTED"},"LEDGER_COMMITTED"],
 ["Duplicate overrides committed",{duplicate:"CONFIRMED",financial:"COMMITTED"},"POSSIBLE_DUPLICATE"],
 ["Blocked overrides review",{policy:"BLOCKED",anomaly:"FLAGGED"},"REJECTED_POLICY"]
].map(([name,overrides,expected])=>({name,facts:{...clean,...overrides},expected}));
function runConsole(binary,source,home,count){
  if(!/^\/tmp\/flowclaim-premise-[A-Za-z0-9]+\/model\.theory$/.test(source))throw Error("Unexpected temporary path");
  return new Promise((resolve,reject)=>{
    // Fixed executable and generated local path only; no user-provided source or shell parameters.
    const child=spawn("/usr/bin/script",["-q","-e","-f","-c","stty -echo; exec "+binary,"/dev/null"],{
      cwd:dirname(binary),env:{PATH:"/usr/local/bin:/usr/bin:/bin",HOME:home,TMPDIR:home,LANG:"C.UTF-8",TERM:"xterm",DOTNET_ROOT:"/usr/share/dotnet",DOTNET_ROOT_X64:"/usr/share/dotnet",...(process.env.PREMISE_BUILD_TRACE==="1"?{COREHOST_TRACE:"1",DOTNET_HOST_TRACE:"1",DOTNET_HOST_TRACE_VERBOSITY:"3"}:{}),DOTNET_CLI_TELEMETRY_OPTOUT:"1",DOTNET_NOLOGO:"1"},stdio:["pipe","pipe","pipe"],detached:true
    });
    let out="",err="",sent=false,exiting=false,settled=false;
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){try{process.kill(-child.pid,"SIGKILL")}catch{}reject(error)}else resolve(value)};
    const timer=setTimeout(()=>finish(Error("Native Premise console timed out: "+out.slice(-500)+" "+err.slice(-300))),18000);
    child.on("error",e=>finish(e));
    child.stdin.on("error",()=>{});
    child.stdout.on("data",chunk=>{
      out+=chunk.toString();if(out.length>262144)return finish(Error("Native output too large"));
      if(!sent&&(/Enter expressions|Type expressions|(?:^|[\r\n])\s*>/.test(out))){
        sent=true;child.stdin.write('(grok "'+source+'")\r\r');
      }
      if(sent&&!exiting&&([...out.matchAll(/FCMODEL_(?:POSSIBLE_DUPLICATE|NEEDS_CORRECTION|REJECTED_POLICY|INCOMPLETE|NEEDS_REVIEW|REJECTED_BUDGET|LEDGER_COMMITTED|READY_FOR_LEDGER)/g)].length===count)){
        exiting=true;child.stdin.write("(bye)\r\r");
      }
    });
    child.stderr.on("data",chunk=>{err+=chunk.toString();if(err.length>262144)finish(Error("Native stderr too large"))});
    child.on("close",code=>{if(code!==0)finish(Error("Native console exited "+code+": "+out.slice(-3500)+" "+err.slice(-3500)));else finish(null,out)});
  });
}
let running=false;
export async function runNative(cases){
  if(!Array.isArray(cases)||cases.length<1||cases.length>CASES.length)throw Error("Invalid case count");
  const args=cases.map(encodeEvidence);
  if(running)throw Error("Model is busy; retry shortly");
  running=true;let home;
  try{
    const binary=(await readFile("/opt/flowclaim-premise/runtime-path","utf8")).trim();
    if(!isAbsolute(binary)||!binary.startsWith("/opt/flowclaim-premise/"))throw Error("Invalid runtime path");
    home=await mkdtemp(join(tmpdir(),"flowclaim-premise-"));
    // The alpha command-line --eval path throws in a headless Linux process.
    // Use the documented interactive (grok) path in a private pseudo-terminal.
    if(!/^\/opt\/flowclaim-premise\/[A-Za-z0-9_./-]+\/premise$/i.test(binary))throw Error("Invalid runtime executable");
    const source=join(home,"model.theory");
    await writeFile(source,NATIVE_MODEL+"\n"+args.map(a=>'(tell user ($ (fcEvaluate '+a.join(" ")+') "\\n"))').join("\n")+"\n",{mode:0o600});
    const stdout=await runConsole(binary,source,home,cases.length);
    const matches=[...stdout.matchAll(/FCMODEL_(POSSIBLE_DUPLICATE|NEEDS_CORRECTION|REJECTED_POLICY|INCOMPLETE|NEEDS_REVIEW|REJECTED_BUDGET|LEDGER_COMMITTED|READY_FOR_LEDGER)/g)].map(m=>m[1]);
    if(matches.length!==cases.length||/\[Failure|\[Warning\s+:Name NotUnderstood/.test(stdout))throw Error("Unexpected native output");
    return matches;
  }finally{running=false;if(home)await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
export async function runSuite(){
  const start=Date.now(), actual=await runNative(CASES.map(c=>c.facts));
  const cases=CASES.map((c,i)=>({name:c.name,expected:c.expected,native:actual[i],reference:reference(c.facts),pass:actual[i]===c.expected&&reference(c.facts)===c.expected}));
  return {modelVersion:MODEL_VERSION,engine:"PREMISE_NATIVE",mode:"READ_ONLY_SHADOW",durationMs:Date.now()-start,passed:cases.filter(c=>c.pass).length,total:cases.length,cases};
}

// Restricted evaluator for the fixed Premise model's expression subset. Not the
// SubThought runtime: only function, if/else, =, /=, or, integers and strings.
// No source from requests, IO, arbitrary calls, agents or mutable state.
function compileFixedModel(source){
  const tokens=source.match(/"[^"\\]*"|[(){}]|[^\s(){}"]+/g)||[];
  let pos=0;
  function parse(depth=0){
    if(depth>32||pos>=tokens.length)throw Error("Invalid model syntax");
    const t=tokens[pos++];
    if(t==="("||t==="{"){
      const close=t==="("?")":"}", items=[];
      while(tokens[pos]!==close){if(pos>=tokens.length)throw Error("Unclosed model expression");items.push(parse(depth+1))}
      pos++;return items;
    }
    if(t===")"||t==="}")throw Error("Unexpected model delimiter");
    return t;
  }
  const ast=parse();
  if(pos!==tokens.length||ast.length!==4||ast[0]!=="function"||ast[1]!=="fcEvaluate"||!Array.isArray(ast[2])||ast[2].length!==FIELDS.length||new Set(ast[2]).size!==FIELDS.length)throw Error("Invalid model definition");
  function evalNode(node,env){
    if(typeof node==="string"){
      if(/^"FCMODEL_[A-Z_]+"$/.test(node))return node.slice(9,-1);
      if(/^\d+$/.test(node))return Number(node);
      if(Object.hasOwn(env,node))return env[node];
      throw Error("Unsupported model token");
    }
    const [op,...args]=node;
    if(op==="if"&&args.length===4&&args[2]==="else")return evalNode(evalNode(args[0],env)?args[1]:args[3],env);
    if(op==="or"&&args.length>0)return args.some(a=>evalNode(a,env)===true);
    if((op==="="||op==="/=")&&args.length===2){const same=evalNode(args[0],env)===evalNode(args[1],env);return op==="="?same:!same;}
    throw Error("Unsupported model operator");
  }
  return values=>evalNode(ast[3],Object.fromEntries(ast[2].map((key,i)=>[key,values[i]])));
}
const evaluateFixed=compileFixedModel(NATIVE_MODEL);
export function compatibility(facts){return evaluateFixed(encodeEvidence(facts));}
export const COMPAT_ENGINE="PREMISE_SUBSET_JS";
export function runCompatibilitySuite(){
  const start=Date.now();
  const cases=CASES.map(c=>{const result=compatibility(c.facts),comparison=reference(c.facts);return {name:c.name,expected:c.expected,result,reference:comparison,pass:result===c.expected&&comparison===c.expected}});
  return {modelVersion:MODEL_VERSION,engine:COMPAT_ENGINE,nativeVerified:false,mode:"READ_ONLY_SHADOW",durationMs:Date.now()-start,passed:cases.filter(c=>c.pass).length,total:cases.length,cases};
}
export function compareCompatibility(facts){
  const result=compatibility(facts),expected=reference(facts);
  return {modelVersion:MODEL_VERSION,engine:COMPAT_ENGINE,nativeVerified:false,mode:"READ_ONLY_SHADOW",facts,result,reference:expected,match:result===expected};
}
