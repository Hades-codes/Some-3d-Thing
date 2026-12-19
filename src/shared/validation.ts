import type { ValidationWarning } from './types.ts';

export const ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MIN_VALID_DIMENSION = 64;
export const LOW_RESOLUTION_THRESHOLD = 512;
export const VERY_LOW_RESOLUTION_THRESHOLD = 256;
export const BLUR_VARIANCE_THRESHOLD = 90;
export const MAX_ASPECT_RATIO = 3.2;

export type DetectedImageFormat = 'png' | 'jpeg' | 'webp';

export interface FileValidationOutcome {
  ok: boolean;
  errorCode?: 'INVALID_FILE' | 'FILE_TOO_LARGE';
  errorMessage?: string;
  detectedFormat?: DetectedImageFormat;
}

export function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return '';
  return fileName.slice(dot).toLowerCase();
}

export function verifyImageMagicBytes(bytes: Uint8Array): DetectedImageFormat | null {
  if (!bytes || bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }

  // WebP: RIFF .... WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }

  return null;
}

export function validateFileMeta(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
  maxBytes: number = MAX_UPLOAD_BYTES,
): FileValidationOutcome {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      errorCode: 'INVALID_FILE',
      errorMessage: 'The uploaded file is empty. Please choose a valid PNG, JPEG, or WebP image.',
    };
  }

  if (sizeBytes > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    const actualMb = (sizeBytes / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `File is ${actualMb} MB, which exceeds the ${maxMb} MB limit. Please compress or resize the image and try again.`,
    };
  }

  const ext = getFileExtension(fileName);
  const normalizedMime = mimeType.toLowerCase().trim();
  const mimeAllowed = (ALLOWED_MIME_TYPES as readonly string[]).includes(normalizedMime);
  const extAllowed = (ALLOWED_EXTENSIONS as readonly string[]).includes(ext);

  if (!mimeAllowed && !extAllowed) {
    return {
      ok: false,
      errorCode: 'INVALID_FILE',
      errorMessage: `Unsupported file type (${ext || normalizedMime || 'unknown'}). Upload a PNG, JPEG, or WebP image.`,
    };
  }

  if (mimeAllowed && ext && !extAllowed) {
    return {
      ok: false,
      errorCode: 'INVALID_FILE',
      errorMessage: `File extension "${ext}" does not match a supported image format. Upload a .png, .jpg, or .webp file.`,
    };
  }

  return { ok: true };
}

export function validateImageBuffer(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
  maxBytes: number = MAX_UPLOAD_BYTES,
): FileValidationOutcome {
  const metaCheck = validateFileMeta(fileName, mimeType, bytes.byteLength, maxBytes);
  if (!metaCheck.ok) return metaCheck;

  const detectedFormat = verifyImageMagicBytes(bytes);
  if (!detectedFormat) {
    return {
      ok: false,
      errorCode: 'INVALID_FILE',
      errorMessage:
        'Invalid or corrupted image file. The file contents do not match a PNG, JPEG, or WebP image header.',
    };
  }

  return { ok: true, detectedFormat };
}

/**
 * Computes the variance of a discrete 3x3 Laplacian filter over a grayscale buffer.
 * Higher scores mean crisper edges; lower scores indicate motion blur or out-of-focus photos.
 */
export function computeLaplacianVariance(
  gray: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 3 || height < 3 || gray.length < width * height) {
    return 0;
  }

  let count = 0;
  let mean = 0;
  let m2 = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - width] +
        gray[idx + width] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];

      count += 1;
      const delta = lap - mean;
      mean += delta / count;
      const delta2 = lap - mean;
      m2 += delta * delta2;
    }
  }

  return count > 1 ? Math.round((m2 / count) * 100) / 100 : 0;
}

export function evaluateImageQuality(
  width: number,
  height: number,
  sharpnessScore: number,
): { ok: boolean; errorMessage?: string; warnings: ValidationWarning[] } {
  const warnings: ValidationWarning[] = [];

  if (width < MIN_VALID_DIMENSION || height < MIN_VALID_DIMENSION) {
    return {
      ok: false,
      errorMessage: `Image dimensions (${width}×${height}) are too small. Minimum size is ${MIN_VALID_DIMENSION}×${MIN_VALID_DIMENSION} pixels.`,
      warnings,
    };
  }

  const minSide = Math.min(width, height);
  const maxSide = Math.max(width, height);

  if (minSide < VERY_LOW_RESOLUTION_THRESHOLD) {
    warnings.push({
      code: 'VERY_LOW_RESOLUTION',
      message: `Low resolution (${width}×${height}px). Results improve significantly with images at least 512×512px.`,
    });
  } else if (minSide < LOW_RESOLUTION_THRESHOLD) {
    warnings.push({
      code: 'LOW_RESOLUTION',
      message: `Moderate resolution (${width}×${height}px). For sharper 3D geometry, try an image 512px or wider.`,
    });
  }

  if (sharpnessScore > 0 && sharpnessScore < BLUR_VARIANCE_THRESHOLD) {
    warnings.push({
      code: 'BLURRY_IMAGE',
      message: `Soft or blurry image detected (sharpness ${Math.round(sharpnessScore)}). A crisper subject with clear edges produces better meshes.`,
    });
  }

  if (maxSide / minSide > MAX_ASPECT_RATIO) {
    warnings.push({
      code: 'HIGH_ASPECT_RATIO',
      message: `Wide aspect ratio (${width}×${height}). Square or centered product framing usually reconstructs more accurately.`,
    });
  }

  return { ok: true, warnings };
}
