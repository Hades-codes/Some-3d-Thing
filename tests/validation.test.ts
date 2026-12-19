import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLaplacianVariance,
  evaluateImageQuality,
  validateFileMeta,
  validateImageBuffer,
  verifyImageMagicBytes,
} from '../src/shared/validation.ts';

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const WEBP_HEADER = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

describe('validation', () => {
  it('detects PNG, JPEG, and WebP magic bytes and rejects spoofed files', () => {
    assert.equal(verifyImageMagicBytes(PNG_HEADER), 'png');
    assert.equal(verifyImageMagicBytes(JPEG_HEADER), 'jpeg');
    assert.equal(verifyImageMagicBytes(WEBP_HEADER), 'webp');
    assert.equal(verifyImageMagicBytes(new TextEncoder().encode('<html>hello</html>')), null);
  });

  it('rejects unsupported file types and mismatched extensions', () => {
    const svg = validateFileMeta('vector.svg', 'image/svg+xml', 1024);
    assert.equal(svg.ok, false);
    assert.equal(svg.errorCode, 'INVALID_FILE');

    const mismatch = validateFileMeta('shell.php', 'image/png', 1024);
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.errorCode, 'INVALID_FILE');
  });

  it('rejects empty and oversized files', () => {
    const empty = validateFileMeta('empty.png', 'image/png', 0);
    assert.equal(empty.ok, false);
    assert.equal(empty.errorCode, 'INVALID_FILE');

    const huge = validateFileMeta('huge.png', 'image/png', 12 * 1024 * 1024, 10 * 1024 * 1024);
    assert.equal(huge.ok, false);
    assert.equal(huge.errorCode, 'FILE_TOO_LARGE');
    assert.match(huge.errorMessage ?? '', /10 MB/);
  });

  it('blocks spoofed non-image bytes even with a .png extension', () => {
    const spoofed = new TextEncoder().encode('not-an-image-just-plain-text');
    const result = validateImageBuffer('innocent.png', 'image/png', spoofed);
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, 'INVALID_FILE');
  });

  it('accepts valid PNG headers', () => {
    const valid = validateImageBuffer('ceramic.png', 'image/png', PNG_HEADER);
    assert.equal(valid.ok, true);
    assert.equal(valid.detectedFormat, 'png');
  });

  it('warns on low resolution and blurry images and rejects tiny images', () => {
    const tiny = evaluateImageQuality(32, 32, 200);
    assert.equal(tiny.ok, false);

    const lowAndBlurry = evaluateImageQuality(220, 220, 42);
    assert.equal(lowAndBlurry.ok, true);
    const codes = lowAndBlurry.warnings.map((w) => w.code);
    assert.ok(codes.includes('VERY_LOW_RESOLUTION'));
    assert.ok(codes.includes('BLURRY_IMAGE'));
  });

  it('computes higher Laplacian variance for sharp edges than flat regions', () => {
    const size = 24;
    const flat = new Uint8Array(size * size).fill(128);
    const sharp = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        sharp[y * size + x] = (x + y) % 2 === 0 ? 20 : 235;
      }
    }
    const flatVar = computeLaplacianVariance(flat, size, size);
    const sharpVar = computeLaplacianVariance(sharp, size, size);
    assert.equal(flatVar, 0);
    assert.ok(sharpVar > 1000);
  });
});
