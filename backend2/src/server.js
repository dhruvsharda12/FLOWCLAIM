import app from "./app.js";
import { startEmbeddedWorker, stopEmbeddedWorker } from "./services/embeddedWorker.js";
import { runDeploymentChecks } from "./services/deploymentChecks.js";
import env from "./config/env.js";
import connectMongoDB from "./config/mongodb.js";
import pool from "./config/postgresql.js";
import redis from "./config/redis.js";
import Claim from "./modules/claims/claim.model.js";
import { initializeReceiptStorage } from "./integrations/s3/storage.js";
import { enqueueClaim, enqueueManagerApproval, getClaimQueue } from "./integrations/bullmq/queue.js";
import { migrate } from "./config/migrate.js";
async function start() {
  if (!process.env.INTERNAL_API_TOKEN || process.env.INTERNAL_API_TOKEN.length < 32) throw new Error("INTERNAL_API_TOKEN must be at least 32 characters");
  await connectMongoDB();
  await Claim.init();
  await initializeReceiptStorage();
  await migrate();
  if (redis.status === "wait") await redis.connect();
  await redis.ping();
  const recover = async () => {
    const {
      rows: paid
    } = await pool.query("SELECT claim_id,recorded_by,paid_at FROM reimbursements");
    for (const r of paid) await Claim.updateOne({
      claimId: r.claim_id,
      status: "APPROVED"
    }, {
      $set: {
        status: "PAID"
      },
      $push: {
        transitions: {
          from: "APPROVED",
          to: "PAID",
          reason: "External payment confirmed by finance",
          actor: r.recorded_by,
          timestamp: r.paid_at
        }
      }
    });
    const pending = await Claim.find({
      $or: [{
        status: {
          $in: ["QUEUED", "SCREENING", "PARSING", "POLICY_CHECK", "ANOMALY_CHECK", "FINANCIAL_CHECK"]
        }
      }, {
        status: {
          $in: ["NEEDS_REVIEW", "POSSIBLE_DUPLICATE"]
        },
        managerDecision: {
          $exists: true
        }
      }]
    }).limit(200).lean();
    for (const c of pending) {
      const key = c.managerDecision ? "manager-" + c.claimId : "verify-" + c.claimId + "-" + (c.revision || 0);
      if (await getClaimQueue().getJob(key)) continue;
      if (c.managerDecision) await enqueueManagerApproval({
        claimId: c.claimId,
        managerId: c.managerDecision.actor,
        action: c.managerDecision.action,
        reason: c.managerDecision.reason
      }); else await enqueueClaim(c.claimId, c.revision || 0);
    }
  };
  let recovering = false;
  const timer = setInterval(async () => {
    if (recovering) return;
    recovering = true;
    try {
      await recover();
    } catch (e) {
      console.error("Queue recovery:", e.message);
    } finally {
      recovering = false;
    }
  }, 30000);
  timer.unref();
  const httpServer=app.listen(env.PORT, env.BIND_HOST, () => {
    console.log("FlowClaim API listening on " + env.PORT);
    const bootWorker=()=>{if(process.env.FLOWCLAIM_EMBED_WORKER==="1")startEmbeddedWorker(env.PORT);};
    if(process.env.FLOWCLAIM_DEPLOY_CHECKS==="1")runDeploymentChecks(env.PORT).catch(e=>console.error("Deployment smoke check failed:",e.message)).finally(bootWorker);
    else bootWorker();
  });
  let shuttingDown=false;
  async function shutdown(){
    if(shuttingDown)return;shuttingDown=true;clearInterval(timer);
    await stopEmbeddedWorker();
    httpServer.close(()=>process.exit(0));
    setTimeout(()=>process.exit(0),5000).unref();
  }
  process.once("SIGTERM",shutdown);process.once("SIGINT",shutdown);
}
start().catch(err => {
  console.error("Startup failed:", err.message);
  process.exit(1);
});
