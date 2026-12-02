import { Queue } from "bullmq";
import Redis from "ioredis";
import env from "../../config/env.js";
let queue, connection;
export function getClaimQueue() {
  if (!queue) {
    connection = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: true,
      connectTimeout: 5000,
      commandTimeout: 10000
    });
    queue = new Queue("claim-processing", {
      connection
    });
    queue.on("error", err => console.error("Claim queue:", err.message));
  }
  return queue;
}
export async function enqueueClaim(claimId, revision = 0) {
  return getClaimQueue().add("process-claim", {
    claimId,
    revision
  }, {
    jobId: "verify-" + claimId + "-" + revision,
    attempts: 5,
    backoff: {
      type: "exponential",
      delay: 2000
    },
    removeOnComplete: false,
    removeOnFail: false
  });
}
export async function enqueueManagerApproval(data) {
  return getClaimQueue().add("commit-manager-approval", data, {
    jobId: "manager-" + data.claimId,
    attempts: 5,
    backoff: {
      type: "exponential",
      delay: 2000
    },
    removeOnComplete: false,
    removeOnFail: false
  });
}
export async function closeClaimQueue() {
  if (queue) await queue.close();
  connection?.disconnect();
  queue = undefined;
  connection = undefined;
}
