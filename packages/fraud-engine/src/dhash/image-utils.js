/**
 * @file packages/fraud-engine/src/dhash/image-utils.js
 * Pure JavaScript image decoding and resampling to a 9x8 grayscale grid.
 */



/**
 * Resamples an arbitrary 2D pixel array to target width x height using box averaging.
 *
 * @param {Uint8Array} srcPixels - Grayscale pixels (width * height)
 * @param {number} srcW
 * @param {number} srcH
 * @param {number} targetW
 * @param {number} targetH
 * @returns {Uint8Array}
 */
export function resampleGrayscale(srcPixels, srcW, srcH, targetW = 9, targetH = 8) {
  const result = new Uint8Array(targetW * targetH);
  const xRatio = srcW / targetW;
  const yRatio = srcH / targetH;

  for (let ty = 0; ty < targetH; ty++) {
    const srcYStart = Math.floor(ty * yRatio);
    const srcYEnd = Math.min(Math.ceil((ty + 1) * yRatio), srcH);

    for (let tx = 0; tx < targetW; tx++) {
      const srcXStart = Math.floor(tx * xRatio);
      const srcXEnd = Math.min(Math.ceil((tx + 1) * xRatio), srcW);

      let sum = 0;
      let count = 0;

      for (let sy = srcYStart; sy < srcYEnd; sy++) {
        const rowOffset = sy * srcW;
        for (let sx = srcXStart; sx < srcXEnd; sx++) {
          sum += srcPixels[rowOffset + sx];
          count++;
        }
      }

      result[ty * targetW + tx] = count > 0 ? Math.round(sum / count) : 0;
    }
  }

  return result;
}

/**
 * Decodes raw or formatted image bytes to a target WxH grayscale grid.
 *
 * @param {Uint8Array|Buffer} buffer
 * @param {number} targetW
 * @param {number} targetH
 * @returns {Promise<Uint8Array>}
 */
export async function decodeToGrayscaleGrid(buffer, targetW = 9, targetH = 8) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  // 1. Direct 72-byte raw grayscale buffer
  if (bytes.length === targetW * targetH) {
    return new Uint8Array(bytes);
  }

  throw new Error('Unsupported image bytes: provide a decoded grayscale grid');
}
