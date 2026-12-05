import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

let child=null,restart=null,stopping=false,failures=0,state="not_started",lastHeartbeat=0;
const workerPath=fileURLToPath(new URL("../../../worker/src/worker.js",import.meta.url));
// The API and worker share one low-cost instance. Only worker-specific settings are inherited.
export function embeddedWorkerHealth(){
  if(process.env.FLOWCLAIM_EMBED_WORKER!=="1")return "external_or_disabled";
  if(state==="ready"&&Date.now()-lastHeartbeat>45000)return "stale";
  return state;
}
export function startEmbeddedWorker(port){
  if(child||stopping)return;
  state="starting";
  const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",
    DATABASE_URL:process.env.DATABASE_URL,REDIS_URL:process.env.REDIS_URL,
    INTERNAL_API_TOKEN:process.env.INTERNAL_API_TOKEN,
    INTERNAL_API_URL:"http://127.0.0.1:"+port+"/internal",WORKER_CONCURRENCY:"1",
    AUDIT_RATE:process.env.AUDIT_RATE||"5",HAMMING_THRESHOLD:process.env.HAMMING_THRESHOLD||"5",
    OCR_PYTHON:"python3",OCR_TESSERACT:"tesseract",OCR_PDFTOPPM:"pdftoppm"};
  const proc=fork(workerPath,[],{env,stdio:["ignore","inherit","inherit","ipc"]});child=proc;
  proc.on("message",m=>{if(m?.type==="worker-ready"||m?.type==="worker-heartbeat"){
    state=m.ready===false?"degraded":"ready";lastHeartbeat=Date.now();
    if(m.type==="worker-ready"){failures=0;console.log("Embedded worker startup check: ready");}
  }});
  proc.on("error",e=>{state="degraded";console.error("Embedded worker error:",e.code||e.name)});
  proc.once("exit",(code,signal)=>{
    child=null;state=stopping?"stopped":"restarting";
    console.warn("Embedded worker exited:",code??signal);
    if(!stopping){restart=setTimeout(()=>startEmbeddedWorker(port),Math.min(60000,5000*2**Math.min(failures++,4)));restart.unref();}
  });
}
export async function stopEmbeddedWorker(){
  stopping=true;clearTimeout(restart);if(!child)return;
  const proc=child;
  await new Promise(resolve=>{
    const timer=setTimeout(()=>{try{proc.kill("SIGKILL")}catch{}resolve()},20000);
    proc.once("exit",()=>{clearTimeout(timer);resolve()});
    proc.kill("SIGTERM");
  });
}
