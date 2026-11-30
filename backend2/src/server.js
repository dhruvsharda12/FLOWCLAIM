import app from "./app.js";
import env from "./config/env.js";
import connectMongoDB from "./config/mongodb.js";
import redis from "./config/redis.js";
import Claim from "./modules/claims/claim.model.js";
import {migrate} from "./config/migrate.js";
async function start(){
 if(!process.env.INTERNAL_API_TOKEN||process.env.INTERNAL_API_TOKEN.length<32)throw new Error("INTERNAL_API_TOKEN must be at least 32 characters");
 await connectMongoDB();
 await Claim.init();
 await migrate();
 if(redis.status==="wait")await redis.connect();
 await redis.ping();
 app.listen(env.PORT,()=>console.log("FlowClaim API listening on "+env.PORT));
}
start().catch(err=>{console.error("Startup failed:",err.message);process.exit(1);});
