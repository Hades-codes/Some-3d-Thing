import { z } from 'zod';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const Vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

const Vec2Schema = z.tuple([z.number().finite(), z.number().finite()]);

export const SurfaceFinishSchema = z.enum([
  'smooth',
  'brushed_metal',
  'leather',
  'knurled',
  'ceramic',
  'wood',
  'fabric',
  'rubber',
  'lens_glass',
  'glass',
  'matte_paint',
  'glossy_paint',
]);

export type SurfaceFinish = z.infer<typeof SurfaceFinishSchema>;

export const ParametricMaterialSchema = z.object({
  name: z.string().min(1).max(64).default('StandardMaterial'),
  baseColorHex: z
    .string()
    .regex(HEX_COLOR_RE)
    .default('#d4d4d8'),
  metallic: z.number().finite().min(0).max(1).default(0.1),
  roughness: z.number().finite().min(0.04).max(1).default(0.45),
  emissiveHex: z.string().regex(HEX_COLOR_RE).optional(),
  emissiveIntensity: z.number().finite().min(0).max(6).default(0),
  opacity: z.number().finite().min(0.05).max(1).default(1),
  doubleSided: z.boolean().default(false),
  clearcoat: z.number().finite().min(0).max(1).default(0),
  surfaceFinish: SurfaceFinishSchema.optional(),
});

export const ParametricPrimitiveKindSchema = z.enum([
  'lathe',
  'tube',
  'sphere',
  'hemisphere',
  'cylinder',
  'cone',
  'torus',
  'capsule',
  'rounded_box',
  'box',
  'extrude_poly',
]);

export const ParametricPartSchema = z.object({
  name: z.string().min(1).max(64),
  kind: ParametricPrimitiveKindSchema,
  position: Vec3Schema.default([0, 0, 0]),
  rotationDeg: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  material: ParametricMaterialSchema,

  // Common sizing / detail parameters
  radius: z.number().finite().positive().optional(),
  radiusTop: z.number().finite().min(0).optional(),
  radiusBottom: z.number().finite().min(0).optional(),
  height: z.number().finite().positive().optional(),
  width: z.number().finite().positive().optional(),
  depth: z.number().finite().positive().optional(),
  bevelRadius: z.number().finite().min(0).optional(),
  bevelThickness: z.number().finite().min(0).optional(),
  bevelSize: z.number().finite().min(0).optional(),
  tubeRadius: z.number().finite().positive().optional(),
  arcDeg: z.number().finite().min(15).max(360).optional(),
  phiStartDeg: z.number().finite().min(-360).max(360).optional(),
  phiLengthDeg: z.number().finite().min(15).max(360).optional(),
  thetaStartDeg: z.number().finite().min(0).max(180).optional(),
  thetaLengthDeg: z.number().finite().min(10).max(180).optional(),
  segments: z.number().int().min(8).max(96).optional(),
  radialSegments: z.number().int().min(8).max(64).optional(),
  openEnded: z.boolean().optional(),
  closed: z.boolean().optional(),
  wallThickness: z.number().finite().min(0).max(0.25).optional(),
  capped: z.boolean().optional(),

  // Curve / profile point arrays
  profile: z.array(Vec2Schema).max(48).optional(),
  points: z.array(Vec3Schema).max(32).optional(),
  polygon: z.array(Vec2Schema).max(48).optional(),
});

export const PhotoCameraSchema = z.object({
  yawDeg: z.number().finite().min(-48).max(48).default(0),
  pitchDeg: z.number().finite().min(-24).max(38).default(6),
});

export const ParametricBlueprintSchema = z.object({
  name: z.string().min(1).max(80),
  category: z.string().min(1).max(40).default('product'),
  symmetry: z.enum(['none', 'bilateral_x', 'radial_y']).default('none'),
  description: z.string().min(1).max(280).default('Multi-part parametric 3D reconstruction'),
  photoCamera: PhotoCameraSchema.optional(),
  parts: z.array(ParametricPartSchema).min(1).max(32),
});

export type ParametricMaterial = z.infer<typeof ParametricMaterialSchema>;
export type ParametricPrimitiveKind = z.infer<typeof ParametricPrimitiveKindSchema>;
export type ParametricPart = z.infer<typeof ParametricPartSchema>;
export type ParametricBlueprint = z.infer<typeof ParametricBlueprintSchema>;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeHex(hex: unknown, fallback = '#d4d4d8'): string {
  if (typeof hex !== 'string') return fallback;
  const trimmed = hex.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return (
      '#' +
      trimmed[1] +
      trimmed[1] +
      trimmed[2] +
      trimmed[2] +
      trimmed[3] +
      trimmed[3]
    ).toLowerCase();
  }
  return fallback;
}

function sanitizeVec3(raw: unknown, fallback: [number, number, number], minVal = -10, maxVal = 10): [number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 3) return fallback;
  const out: [number, number, number] = [fallback[0], fallback[1], fallback[2]];
  for (let i = 0; i < 3; i++) {
    const v = Number(raw[i]);
    if (Number.isFinite(v)) out[i] = clamp(v, minVal, maxVal);
  }
  return out;
}

function sanitizeVec2Array(
  raw: unknown,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  maxLen: number,
): Array<[number, number]> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<[number, number]> = [];
  for (const item of raw) {
    if (out.length >= maxLen) break;
    if (!Array.isArray(item) || item.length !== 2) continue;
    const x = Number(item[0]);
    const y = Number(item[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push([clamp(x, minX, maxX), clamp(y, minY, maxY)]);
  }
  return out.length >= 2 ? out : undefined;
}

function sanitizeVec3Array(
  raw: unknown,
  minVal: number,
  maxVal: number,
  maxLen: number,
): Array<[number, number, number]> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<[number, number, number]> = [];
  for (const item of raw) {
    if (out.length >= maxLen) break;
    if (!Array.isArray(item) || item.length !== 3) continue;
    const x = Number(item[0]);
    const y = Number(item[1]);
    const z = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    out.push([clamp(x, minVal, maxVal), clamp(y, minVal, maxVal), clamp(z, minVal, maxVal)]);
  }
  return out.length >= 2 ? out : undefined;
}

const VALID_KINDS = new Set<string>(ParametricPrimitiveKindSchema.options);

/**
 * Sanitizes and clamps a raw LLM-produced JSON blueprint into a guaranteed-valid
 * ParametricBlueprint. Drops degenerate parts instead of throwing on minor schema drift.
 */
export function normalizeParametricBlueprint(raw: unknown): ParametricBlueprint {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Parametric blueprint must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawParts = Array.isArray(obj.parts) ? obj.parts : [];
  const normalizedParts: ParametricPart[] = [];

  for (let i = 0; i < rawParts.length && normalizedParts.length < 32; i++) {
    const p = rawParts[i];
    if (!p || typeof p !== 'object') continue;
    const pr = p as Record<string, unknown>;
    const rawKind = typeof pr.kind === 'string' ? pr.kind.trim().toLowerCase() : '';
    if (!VALID_KINDS.has(rawKind)) continue;
    const kind = rawKind as ParametricPrimitiveKind;

    const rawMat = (pr.material && typeof pr.material === 'object'
      ? pr.material
      : {}) as Record<string, unknown>;
    const emissiveHex =
      typeof rawMat.emissiveHex === 'string' && rawMat.emissiveHex.trim()
        ? sanitizeHex(rawMat.emissiveHex, '#000000')
        : undefined;
    const validFinish =
      typeof rawMat.surfaceFinish === 'string' &&
      SurfaceFinishSchema.safeParse(rawMat.surfaceFinish.trim().toLowerCase()).success
        ? (rawMat.surfaceFinish.trim().toLowerCase() as SurfaceFinish)
        : undefined;
    const material: ParametricMaterial = {
      name:
        typeof rawMat.name === 'string' && rawMat.name.trim()
          ? rawMat.name.trim().slice(0, 64)
          : `PartMaterial_${i + 1}`,
      baseColorHex: sanitizeHex(rawMat.baseColorHex ?? rawMat.color, '#cbd5e1'),
      metallic: clamp(Number(rawMat.metallic ?? 0.1), 0, 1),
      roughness: clamp(Number(rawMat.roughness ?? 0.45), 0.04, 1),
      ...(emissiveHex && emissiveHex !== '#000000' ? { emissiveHex } : {}),
      emissiveIntensity: clamp(Number(rawMat.emissiveIntensity ?? (emissiveHex ? 1.5 : 0)), 0, 6),
      opacity: clamp(Number(rawMat.opacity ?? 1), 0.05, 1),
      doubleSided: Boolean(rawMat.doubleSided ?? (kind === 'hemisphere' || kind === 'lathe')),
      clearcoat: clamp(Number(rawMat.clearcoat ?? 0), 0, 1),
      ...(validFinish ? { surfaceFinish: validFinish } : {}),
    };

    const rawScale = sanitizeVec3(pr.scale, [1, 1, 1], 0.02, 8);
    const profile = sanitizeVec2Array(pr.profile, 0.001, 4, -4, 4, 48);
    const points = sanitizeVec3Array(pr.points, -5, 5, 32);
    const polygon = sanitizeVec2Array(pr.polygon, -4, 4, -4, 4, 48);

    // Drop geometry-less curve/extrude primitives so builders never produce empty meshes
    if (kind === 'lathe' && (!profile || profile.length < 2)) continue;
    if (kind === 'tube' && (!points || points.length < 2)) continue;
    if (kind === 'extrude_poly' && (!polygon || polygon.length < 3)) continue;

    const positiveOpt = (val: unknown, minV: number, maxV: number): number | undefined => {
      if (val === undefined || val === null) return undefined;
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? clamp(n, minV, maxV) : undefined;
    };
    const nonNegOpt = (val: unknown, maxV: number): number | undefined => {
      if (val === undefined || val === null) return undefined;
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? clamp(n, 0, maxV) : undefined;
    };
    const intOpt = (val: unknown, minV: number, maxV: number): number | undefined => {
      if (val === undefined || val === null) return undefined;
      const n = Number(val);
      return Number.isFinite(n) ? Math.round(clamp(n, minV, maxV)) : undefined;
    };

    normalizedParts.push({
      name:
        typeof pr.name === 'string' && pr.name.trim()
          ? pr.name.trim().slice(0, 64)
          : `${kind}_${i + 1}`,
      kind,
      position: sanitizeVec3(pr.position, [0, 0, 0], -6, 6),
      rotationDeg: sanitizeVec3(pr.rotationDeg, [0, 0, 0], -360, 360),
      scale: rawScale,
      material,
      radius: positiveOpt(pr.radius, 0.005, 4),
      radiusTop: nonNegOpt(pr.radiusTop, 4),
      radiusBottom: nonNegOpt(pr.radiusBottom, 4),
      height: positiveOpt(pr.height, 0.005, 6),
      width: positiveOpt(pr.width, 0.005, 6),
      depth: positiveOpt(pr.depth, 0.005, 6),
      bevelRadius: nonNegOpt(pr.bevelRadius, 0.5),
      bevelThickness: nonNegOpt(pr.bevelThickness, 0.25),
      bevelSize: nonNegOpt(pr.bevelSize, 0.25),
      tubeRadius: positiveOpt(pr.tubeRadius, 0.003, 1.5),
      arcDeg: positiveOpt(pr.arcDeg, 15, 360),
      phiStartDeg:
        pr.phiStartDeg !== undefined ? clamp(Number(pr.phiStartDeg), -360, 360) : undefined,
      phiLengthDeg: positiveOpt(pr.phiLengthDeg, 15, 360),
      thetaStartDeg:
        pr.thetaStartDeg !== undefined ? clamp(Number(pr.thetaStartDeg), 0, 180) : undefined,
      thetaLengthDeg: positiveOpt(pr.thetaLengthDeg, 10, 180),
      segments: intOpt(pr.segments, 8, 96),
      radialSegments: intOpt(pr.radialSegments, 8, 64),
      openEnded: pr.openEnded !== undefined ? Boolean(pr.openEnded) : undefined,
      closed: pr.closed !== undefined ? Boolean(pr.closed) : undefined,
      wallThickness: nonNegOpt(pr.wallThickness, 0.25),
      capped: pr.capped !== undefined ? Boolean(pr.capped) : undefined,
      profile,
      points,
      polygon,
    });
  }

  if (normalizedParts.length === 0) {
    throw new Error('Parametric blueprint contained no valid 3D parts.');
  }

  const rawSym = typeof obj.symmetry === 'string' ? obj.symmetry.trim().toLowerCase() : 'none';
  const symmetry: ParametricBlueprint['symmetry'] =
    rawSym === 'bilateral_x' || rawSym === 'radial_y' ? rawSym : 'none';

  const rawCam =
    obj.photoCamera && typeof obj.photoCamera === 'object'
      ? (obj.photoCamera as Record<string, unknown>)
      : null;
  const photoCamera = rawCam
    ? {
        yawDeg: clamp(Number(rawCam.yawDeg ?? 0), -48, 48),
        pitchDeg: clamp(Number(rawCam.pitchDeg ?? 6), -24, 38),
      }
    : undefined;

  const parsed = ParametricBlueprintSchema.safeParse({
    name:
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim().slice(0, 80)
        : 'Parametric Object',
    category:
      typeof obj.category === 'string' && obj.category.trim()
        ? obj.category.trim().slice(0, 40)
        : 'product',
    symmetry,
    description:
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim().slice(0, 280)
        : 'Multi-part parametric 3D reconstruction',
    ...(photoCamera ? { photoCamera } : {}),
    parts: normalizedParts,
  });

  if (!parsed.success) {
    throw new Error(`Invalid parametric blueprint: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`);
  }
  return parsed.data;
}
