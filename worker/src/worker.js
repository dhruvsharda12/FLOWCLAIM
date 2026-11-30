/**
 * @file worker/src/worker.js
 * Main entry point for the BullMQ background worker daemon.
 */

import 'dotenv/config';
import pg from 'pg';
import sharp from 'sharp';
import { createLedger } from '../../packages/ledger/src/index.js';
import * as policyEngine from '../../packages/policy-engine/src/index.js';
import { createAnomalyEngine } from '../../packages/anomaly-engine/src/index.js';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config/index.js';
import { QUEUE_NAME, JOB_NAMES } from './queues/claimQueue.js';
import { createClaimStateClient } from './services/claimStateClient.js';
import { createReceiptStorageClient } from './integrations/s3Client.js';
import { createFraudEngine, createRedisFingerprintStore } from '@flowclaim/fraud-engine';
import { createReceiptAiAdapter } from './services/stageAdapters.js';
import { createProcessClaimProcessor } from './processors/processClaim.js';
import { createCommitManagerApprovalProcessor } from './processors/commitManagerApproval.js';
import { createReconciliationService } from './services/reconciliationService.js';

async function bootstrap() {
  console.log(`[FlowClaim Worker] Initializing on queue '${QUEUE_NAME}' (env: ${config.env})...`);

  const redisConnection = new Redis(config.redisUrl, { maxRetriesPerRequest:null, enableReadyCheck:false });
  const fingerprintStore = createRedisFingerprintStore(redisConnection);
  const fraudEngine = createFraudEngine({
    store: fingerprintStore,
    config: { hammingThreshold: config.worker.hammingThreshold,
      decodeImage: async bytes => new Uint8Array(await sharp(Buffer.from(bytes),{limitInputPixels:25000000}).rotate().flatten({background:'#ffffff'}).resize(9,8,{fit:'fill'}).toColourspace('b-w').raw().toBuffer())
    },
  });

  // 3. Initialize ports and stage services
  const claimState = createClaimStateClient();
  const storage = createReceiptStorageClient();
  const receiptAi = createReceiptAiAdapter({ apiKey: config.gemini.apiKey, config: { model: config.gemini.model } });
  if (!process.env.DATABASE_URL || !process.env.INTERNAL_API_TOKEN || !config.gemini.apiKey || !process.env.GEMINI_MODEL) throw new Error('DATABASE_URL, INTERNAL_API_TOKEN, GEMINI_API_KEY and GEMINI_MODEL are required');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const ledger = createLedger({ pool });
  await pool.query('SELECT 1 FROM ledger_entries LIMIT 0');
  const anomalyEngine = createAnomalyEngine({ config: { k: 5, threshold: 2.5 } });

  const processClaimProcessor = createProcessClaimProcessor({
    claimState,
    storage,
    fraudEngine,
    receiptAi,
    policyEngine,
    anomalyEngine,
    ledger,
  });

  const commitManagerApprovalProcessor = createCommitManagerApprovalProcessor({
    claimState,
    ledger,
  });

  const reconciliationService = createReconciliationService({
    claimState,
    ledger,
  });

  // 4. Router function for BullMQ jobs
  async function jobRouter(job) {
    console.log(`[FlowClaim Worker] Executing job '${job.name}' (id: ${job.id})`);
    switch (job.name) {
      case JOB_NAMES.PROCESS_CLAIM:
        return processClaimProcessor(job);
      case JOB_NAMES.COMMIT_MANAGER_APPROVAL:
        return commitManagerApprovalProcessor(job);
      case JOB_NAMES.RECONCILE_LEDGER:
        return reconciliationService.reconcile();
      default:
        throw new Error(`Unknown job type '${job.name}' received by worker`);
    }
  }


  // 5. Initialize BullMQ Worker
  const worker = new Worker(QUEUE_NAME, jobRouter, {
    connection: redisConnection,
    concurrency: config.worker.concurrency,
  });

  worker.on('error', err => console.error('Worker connection error:',err.message));
  await worker.waitUntilReady();
  const reconcileTimer=setInterval(()=>reconciliationService.reconcile().catch(e=>console.error('Reconciliation:',e.message)),60000);
  reconcileTimer.unref();
  worker.on('completed', (job) => {
    console.log(`[FlowClaim Worker] Job '${job.name}' (id: ${job.id}) COMPLETED.`);
  });

  worker.on('failed', async (job, err) => {
    console.error(`[FlowClaim Worker] Job '${job?.name}' (id: ${job?.id}) FAILED:`, err.message);
    if (job?.data?.claimId) {
      try {
        await claimState.recordFailure(job.data.claimId, {
          stage: job.name,
          code: 'WORKER_JOB_FAILED',
          message: err.message,
          attempt: job.attemptsMade || 1,
        });
      } catch {
        // Suppress secondary reporting errors
      }
    }
  });

  // Graceful shutdown handling
  const shutdown = async (signal) => {
    console.log(`[FlowClaim Worker] Received ${signal}. Shutting down gracefully...`);
    clearInterval(reconcileTimer);
    await worker.close();
    if (redisConnection) redisConnection.disconnect();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  console.log(`[FlowClaim Worker] Listening with concurrency ${config.worker.concurrency}. Ready.`);
  return worker;
}

// Auto-start when executed directly
if (process.argv[1] && process.argv[1].endsWith('worker.js')) {
  bootstrap().catch((err) => {
    console.error('[FlowClaim Worker] Fatal error on startup:', err);
    process.exit(1);
  });
}

export { bootstrap };
