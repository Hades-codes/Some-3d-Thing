import {
  MAX_UPLOAD_BYTES,
  computeLaplacianVariance,
  evaluateImageQuality,
  validateImageBuffer,
} from '../shared/validation.ts';
import type { ImageInspection, ValidationWarning } from '../shared/types.ts';

export interface ClientInspectionOutcome {
  ok: boolean;
  errorCode?: 'INVALID_FILE' | 'FILE_TOO_LARGE';
  errorMessage?: string;
  inspection?: ImageInspection;
  warnings: ValidationWarning[];
  previewUrl?: string;
}

export async function inspectClientImageFile(
  file: File,
  maxBytes: number = MAX_UPLOAD_BYTES,
): Promise<ClientInspectionOutcome> {
  const headerSlice = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  // Check meta + magic bytes before attempting to decode image bitmap
  if (file.size > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    const actualMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `File is ${actualMb} MB, which exceeds the ${maxMb} MB limit. Please compress or resize the image and try again.`,
      warnings: [],
    };
  }

  const headerCheck = validateImageBuffer(file.name, file.type, headerSlice, maxBytes);
  if (!headerCheck.ok || !headerCheck.detectedFormat) {
    return {
      ok: false,
      errorCode: headerCheck.errorCode ?? 'INVALID_FILE',
      errorMessage: headerCheck.errorMessage ?? 'Unsupported or corrupted image file.',
      warnings: [],
    };
  }

  const previewUrl = URL.createObjectURL(file);

  try {
    const bitmap = await createImageBitmap(file);
    const width = bitmap.width;
    const height = bitmap.height;

    // Downscale to <= 256px for fast Laplacian blur variance calculation
    const maxSide = Math.max(width, height);
    const scale = maxSide > 256 ? 256 / maxSide : 1;
    const sw = Math.max(4, Math.round(width * scale));
    const sh = Math.max(4, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    let sharpnessScore = 0;

    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, sw, sh);
      const imageData = ctx.getImageData(0, 0, sw, sh);
      const gray = new Uint8Array(sw * sh);
      const px = imageData.data;
      for (let i = 0; i < sw * sh; i++) {
        gray[i] = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
      }
      sharpnessScore = computeLaplacianVariance(gray, sw, sh);
    }
    bitmap.close();

    const quality = evaluateImageQuality(width, height, sharpnessScore);
    if (!quality.ok) {
      URL.revokeObjectURL(previewUrl);
      return {
        ok: false,
        errorCode: 'INVALID_FILE',
        errorMessage: quality.errorMessage ?? 'Image dimensions are too small.',
        warnings: [],
      };
    }

    return {
      ok: true,
      previewUrl,
      warnings: quality.warnings,
      inspection: {
        width,
        height,
        format: headerCheck.detectedFormat,
        sizeBytes: file.size,
        sharpnessScore,
        warnings: quality.warnings,
      },
    };
  } catch {
    URL.revokeObjectURL(previewUrl);
    return {
      ok: false,
      errorCode: 'INVALID_FILE',
      errorMessage: 'The browser could not decode this image. Please upload a valid PNG, JPEG, or WebP file.',
      warnings: [],
    };
  }
}
