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
import { createLocalReceiptAdapter } from './services/stageAdapters.js';
import { createProcessClaimProcessor } from './processors/processClaim.js';
import { createCommitManagerApprovalProcessor } from './processors/commitManagerApproval.js';
import { createReconciliationService } from './services/reconciliationService.js';

// Connect the services before accepting verification jobs.
async function bootstrap() {
  const required = {
    DATABASE_URL: config.postgresUrl,
    REDIS_URL: config.redisUrl,
    INTERNAL_API_TOKEN: config.internalApiToken,
  };
  const missing = Object.keys(required).filter(key => !required[key].trim());
  if (missing.length) throw new Error(`Missing worker configuration: ${missing.join(', ')}`);
  if (config.internalApiToken.length < 32) throw new Error('INTERNAL_API_TOKEN must be at least 32 characters');
  verifyServiceUrl('DATABASE_URL', config.postgresUrl, ['postgres:', 'postgresql:']);
  verifyServiceUrl('REDIS_URL', config.redisUrl, ['redis:', 'rediss:']);
  verifyServiceUrl('INTERNAL_API_URL', config.internalApiUrl, ['http:', 'https:']);

  console.log(`[FlowClaim Worker] Initializing on queue '${QUEUE_NAME}' (env: ${config.env})...`);

  const receiptAi = createLocalReceiptAdapter(config.ocr);
  await receiptAi.check();
  const claimState = createClaimStateClient();
  await verifyDependency('Internal API (INTERNAL_API_URL / INTERNAL_API_TOKEN)', () => claimState.getActivePolicy());
  const pool = new pg.Pool({ connectionString: config.postgresUrl, connectionTimeoutMillis: 5000 });
  pool.on('error', error => console.error('Worker PostgreSQL pool error:', error.code || error.name));
  const redisConnection = new Redis(config.redisUrl, { lazyConnect: true, connectTimeout: 5000, maxRetriesPerRequest: null });
  redisConnection.on('error', error => console.error('Worker Redis error:', error.code || error.name));
  try {
    await verifyDependency('PostgreSQL (DATABASE_URL)', () => pool.query('SELECT 1 FROM ledger_entries LIMIT 0'));
    await verifyDependency('Redis (REDIS_URL)', () => redisConnection.connect());
  } catch (error) {
    redisConnection.disconnect();
    await pool.end();
    throw error;
  }
  const fingerprintStore = createRedisFingerprintStore(redisConnection);
  const fraudEngine = createFraudEngine({
    store: fingerprintStore,
    config: { hammingThreshold: config.worker.hammingThreshold,
      decodeImage: async bytes => new Uint8Array(await sharp(Buffer.from(bytes),{limitInputPixels:25000000}).rotate().flatten({background:'#ffffff'}).resize(9,8,{fit:'fill'}).toColourspace('b-w').raw().toBuffer())
    },
  });

  // 3. Initialize ports and stage services
  const storage = createReceiptStorageClient();
  const ledger = createLedger({ pool });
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
  // Send each queue job to the processor for its job name.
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
  process.send?.({type:"worker-ready",ready:true});
  const heartbeat=setInterval(()=>process.send?.({type:"worker-heartbeat",ready:redisConnection.status==="ready"&&worker.isRunning()}),15000);heartbeat.unref();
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
  // Stop taking jobs and release connections before the process exits.
  const shutdown = async (signal) => {
    console.log(`[FlowClaim Worker] Received ${signal}. Shutting down gracefully...`);
    clearInterval(reconcileTimer);clearInterval(heartbeat);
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

function verifyServiceUrl(key, value, protocols) {
  const url = URL.parse(value);
  if (!url?.hostname || !protocols.includes(url.protocol)) {
    throw new Error(`Invalid worker configuration: ${key}`);
  }
}

async function verifyDependency(label, connect) {
  try {
    await connect();
  } catch (error) {
    const code = error.httpStatus || error.code || error.cause?.code || error.errors?.[0]?.code || error.name;
    throw new Error(`${label} startup check failed (${code})`);
  }
}

// Auto-start when executed directly
if (process.argv[1] && process.argv[1].endsWith('worker.js')) {
  bootstrap().catch((err) => {
    console.error('[FlowClaim Worker] Fatal error on startup:', err.message);
    process.exit(1);
  });
}

export { bootstrap };
