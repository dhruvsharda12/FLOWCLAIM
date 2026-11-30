import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { config } from '../src/config/index.js';
import { createLocalReceiptAdapter } from '../src/services/stageAdapters.js';

const manifest = process.argv[2];
if (!manifest) throw new Error('Usage: npm run evaluate:ocr -- <manifest.json>');
const examples = JSON.parse(await readFile(manifest, 'utf8'));
if (!Array.isArray(examples) || !examples.length || !examples.every(example =>
  typeof example.file === 'string' && typeof example.contentType === 'string' &&
  typeof example.mismatch === 'boolean' && Number.isSafeInteger(example.claim?.totalMinor) &&
  typeof example.claim.currency === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(example.claim.transactionDate)
)) throw new Error('Invalid receipt evaluation manifest');
if (!examples.some(example => example.mismatch) || !examples.some(example => !example.mismatch)) {
  throw new Error('Evaluation requires both matching and mismatching claims');
}

const adapter = createLocalReceiptAdapter(config.ocr);
await adapter.check();
let correct = 0;
let classified = 0;
let flagged = 0;
let truePositives = 0;
for (const { file, contentType, claim, mismatch } of examples) {
  const result = await adapter.extract({ bytes: await readFile(resolve(dirname(manifest), file)), contentType });
  if (result.retryable) throw new Error('Receipt OCR unavailable during evaluation');
  if (!result.ok) continue;
  classified++;
  const predictedMismatch = ['totalMinor', 'currency', 'transactionDate']
    .some(field => result.data[field] !== claim[field]);
  if (predictedMismatch === mismatch) correct++;
  if (predictedMismatch) flagged++;
  if (predictedMismatch && mismatch) truePositives++;
}
const accuracy = correct / examples.length;
const precision = flagged ? truePositives / flagged : null;
const recall = truePositives / examples.filter(example => example.mismatch).length;
console.log(JSON.stringify({ samples: examples.length, abstained: examples.length - classified,
  accuracy, precision, recall, coverage: classified / examples.length }, null, 2));
if (accuracy < 0.9 || precision === null || precision < 0.9) process.exitCode = 1;
