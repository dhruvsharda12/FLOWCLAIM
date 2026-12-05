import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createExtractionError } from '../../../packages/receipt-ai/src/extraction/errors.js';
import { SUPPORTED_CONTENT_TYPES } from '../../../packages/receipt-ai/src/schemas/receipt.js';
import { validateExtraction } from '../../../packages/receipt-ai/src/validation/validator.js';

const script = fileURLToPath(new URL('../../ocr/receipt.py', import.meta.url));
const maxBytes = 10 * 1024 * 1024;
const modelId = 'local-tesseract';
const receiptEnvironment = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => /^(path|systemroot|windir|temp|tmp|tmpdir|tessdata_prefix)$/i.test(name)));

export function createLocalReceiptAdapter({ python = 'python', tesseract = 'tesseract', pdftoppm = 'pdftoppm' } = {}) {
  const run = (mode, bytes) => new Promise((resolve, reject) => {
    const child = execFile(python, ['-I', script, mode, tesseract, pdftoppm], {
      env: receiptEnvironment,
      timeout: 35000,
      maxBuffer: 16 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      error.stderrText = typeof stderr === 'string' ? stderr.trim() : '';
      return reject(error);
    });
    child.stdin.on('error', reject);
    child.stdin.end(bytes);
  });

  return {
    async check() {
      try {
        await run('--check');
      } catch {
        throw new Error('Local receipt OCR unavailable. Check Python, Tesseract with English data, and Poppler.');
      }
    },
    async extract({ bytes, contentType }) {
      if (!SUPPORTED_CONTENT_TYPES.includes(contentType)) {
        return createExtractionError('UNSUPPORTED_FILE', 'Unsupported receipt format');
      }
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxBytes) {
        return createExtractionError('MALFORMED_OUTPUT', 'Receipt size is outside the supported range');
      }
      let input = bytes;
      let mode = contentType;
      if (contentType !== 'application/pdf') {
        try {
          input = await sharp(bytes, { limitInputPixels: 25_000_000 })
            .rotate().resize(2500, 2500, { fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#fff' }).grayscale().png().toBuffer();
          mode = 'image/png';
        } catch {
          return createExtractionError('MALFORMED_OUTPUT', 'Receipt image could not be decoded');
        }
      }
      let raw;
      try {
        raw = JSON.parse(await run(mode, input));
      } catch (error) {
        const reason = error.stderrText?.split(/\r?\n/)[0]?.trim().slice(0, 200);
        return error.code === 2
          ? createExtractionError('MISSING_FIELD', reason || 'Receipt fields could not be read unambiguously')
          : createExtractionError('MODEL_UNAVAILABLE', 'Local receipt OCR failed to run');
      }
      const missingFacts = ['receipt.lineItemCount'];
      if (raw.taxMinor === null) missingFacts.push('receipt.taxMinor');
      const validated = validateExtraction(raw.taxMinor === null
        ? { ...raw, taxMinor: 0, subtotalMinor: null }
        : raw);
      if (!validated.ok) return createExtractionError(validated.code, validated.message);
      return {
        ok: true,
        data: {
          ...validated.data,
          taxMinor: raw.taxMinor,
          subtotalMinor: raw.subtotalMinor,
          missingFacts,
          modelId,
          extractedAt: new Date().toISOString(),
        },
      };
    },
    async summarize({ decision, violations = [] }) {
      const details = violations.map(({ description }) => description).join(' ');
      return {
        text: [decision.outcome, decision.reasonCodes.join(', '), details].filter(Boolean).join('. '),
        modelId: 'system-deterministic',
        generatedAt: new Date().toISOString(),
      };
    },
  };
}
