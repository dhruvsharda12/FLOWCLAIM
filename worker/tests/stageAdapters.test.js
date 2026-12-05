import { test } from 'node:test';
import assert from 'node:assert/strict';

async function loadOcrDeps(t) {
  let sharp;
  try {
    ({ default: sharp } = await import('sharp'));
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') {
      t.skip('sharp is not installed');
      return null;
    }
    throw error;
  }
  const { createLocalReceiptAdapter } = await import('../src/services/stageAdapters.js');
  const python = process.env.OCR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const adapter = createLocalReceiptAdapter({
    python,
    tesseract: process.env.OCR_TESSERACT || 'tesseract',
    pdftoppm: process.env.OCR_PDFTOPPM || 'pdftoppm',
  });
  try {
    await adapter.check();
  } catch {
    t.skip('Local OCR binaries are not installed');
    return null;
  }
  return { sharp, adapter };
}

function renderReceiptSvg(sharp, lines) {
  const rows = lines
    .map((line, index) => `<text x="45" y="${70 + index * 56}">${line.replaceAll('&', '&amp;')}</text>`)
    .join('');
  return sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${90 + lines.length * 56}">` +
    `<rect width="100%" height="100%" fill="white"/>` +
    `<g font-family="sans-serif" font-size="36">${rows}</g></svg>`
  )).png().toBuffer();
}

test('local receipt adapter extracts grayscale GST invoice with combined bill and date', async (t) => {
  const deps = await loadOcrDeps(t);
  if (!deps) return;
  const png = await renderReceiptSvg(deps.sharp, [
    'Metro Bites Cafe',
    'TAX INVOICE',
    'Bill No. : MB/76845 Date : 14-Jan-2025',
    'Subtotal 894.00',
    'CGST @ 2.5% 22.35',
    'SGST @ 2.5% 22.35',
    'Grand Total (INR) 938.70',
  ]);
  const res = await deps.adapter.extract({ bytes: png, contentType: 'image/png' });
  assert.equal(res.ok, true, res.message);
  assert.equal(res.data.merchant, 'Metro Bites Cafe');
  assert.equal(res.data.transactionDate, '2025-01-14');
  assert.equal(res.data.currency, 'INR');
  assert.equal(res.data.subtotalMinor, 89400);
  assert.equal(res.data.taxMinor, 4470);
  assert.equal(res.data.totalMinor, 93870);
});

test('local receipt adapter surfaces specific unreadable field error from OCR parser', async (t) => {
  const deps = await loadOcrDeps(t);
  if (!deps) return;
  const png = await renderReceiptSvg(deps.sharp, [
    'Metro Bites Cafe',
    'TAX INVOICE',
    'Grand Total INR 938.70',
  ]);
  const res = await deps.adapter.extract({ bytes: png, contentType: 'image/png' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'MISSING_FIELD');
  assert.equal(res.message, 'Transaction date unreadable');
});
