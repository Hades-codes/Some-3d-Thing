import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Document, NodeIO } from '@gltf-transform/core';
import {
  KHRMaterialsClearcoat,
  KHRMaterialsEmissiveStrength,
} from '@gltf-transform/extensions';
import type {
  MeshQualityPreset,
  ModelStats,
} from '../src/shared/types.ts';
import type {
  ParametricBlueprint,
  ParametricMaterial,
  ParametricPart,
  SurfaceFinish,
} from '../src/shared/parametric3d.ts';
import type { IndexedMesh } from './meshProcessor.ts';
import {
  getProceduralPbrTextures,
  inferSurfaceFinish,
} from './pbrTextureGen.ts';
import { computePhotoProjectionOntoParts } from './photoProjector.ts';

export interface ParametricVariantProfile {
  label: string;
  profile: string;
  segmentMultiplier: number;
  roughnessOffset: number;
  metallicOffset: number;
  clearcoatBoost: number;
}

export const PARAMETRIC_VARIANT_PROFILES: ParametricVariantProfile[] = [
  {
    label: 'Faithful Parametric',
    profile: 'True multi-part CAD geometry & balanced PBR materials',
    segmentMultiplier: 1.0,
    roughnessOffset: 0,
    metallicOffset: 0,
    clearcoatBoost: 0,
  },
  {
    label: 'High-Detail Smooth',
    profile: 'Extra-fine radial curvature & ultra-smooth bevels',
    segmentMultiplier: 1.35,
    roughnessOffset: -0.02,
    metallicOffset: 0.02,
    clearcoatBoost: 0.05,
  },
  {
    label: 'Refined Metallic PBR',
    profile: 'Crisper specular highlights & showroom surface polish',
    segmentMultiplier: 1.15,
    roughnessOffset: -0.08,
    metallicOffset: 0.08,
    clearcoatBoost: 0.14,
  },
  {
    label: 'Compact Studio Web',
    profile: 'Streamlined smooth primitives optimized for fast delivery',
    segmentMultiplier: 0.72,
    roughnessOffset: 0.02,
    metallicOffset: 0,
    clearcoatBoost: 0,
  },
];

export interface BuiltParametricGlb {
  glbBuffer: Buffer;
  mergedMesh: IndexedMesh;
  stats: ModelStats;
  partCount: number;
  photoProjection?: {
    applied: boolean;
    silhouetteIoU: number;
    projectedTriangleRatio: number;
    lockedYawDeg: number;
    lockedPitchDeg: number;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function presetSegmentScale(preset: MeshQualityPreset): number {
  if (preset === 'draft') return 0.7;
  if (preset === 'high') return 1.35;
  return 1.0;
}

function hexToLinearRgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

/**
 * Generates a thickened hollow lathe profile so thin-walled objects like lamp shades,
 * bowls, and vases look solid from every viewing angle (inside & outside).
 */
function buildThickLathePoints(
  profile: Array<[number, number]>,
  wallThickness: number,
): THREE.Vector2[] {
  const outer = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  if (wallThickness <= 0.001 || outer.length < 2) {
    return outer;
  }

  const inner: THREE.Vector2[] = [];
  for (let i = outer.length - 1; i >= 0; i--) {
    const p = outer[i];
    const prev = outer[Math.max(0, i - 1)];
    const next = outer[Math.min(outer.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    // Inward normal in (r, y) plane
    let nx = -ty / len;
    let ny = tx / len;
    // Flip if pointing outward on average when moving upward along profile
    if (outer[outer.length - 1].y >= outer[0].y) {
      nx = -nx;
      ny = -ny;
    }
    inner.push(
      new THREE.Vector2(
        Math.max(0.002, p.x - nx * wallThickness),
        p.y - ny * wallThickness,
      ),
    );
  }
  return [...outer, ...inner, outer[0].clone()];
}

function buildHollowHemisphereGeometry(
  radius: number,
  wallThickness: number,
  widthSegs: number,
  heightSegs: number,
  thetaLengthRad: number,
): THREE.BufferGeometry {
  const steps = Math.max(12, heightSegs);
  const outerPts: Array<[number, number]> = [];
  // Build meridian from top pole (theta=0) down to rim (theta=thetaLength)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const theta = t * thetaLengthRad;
    const r = Math.max(0.002, Math.sin(theta) * radius);
    const y = Math.cos(theta) * radius;
    outerPts.push([r, y]);
  }
  const thickness = wallThickness > 0.001 ? Math.min(wallThickness, radius * 0.25) : 0;
  const pts =
    thickness > 0
      ? (() => {
          const out = outerPts.map(([r, y]) => new THREE.Vector2(r, y));
          const innerR = Math.max(0.01, radius - thickness);
          const inner: THREE.Vector2[] = [];
          for (let i = steps; i >= 0; i--) {
            const t = i / steps;
            const theta = t * thetaLengthRad;
            inner.push(
              new THREE.Vector2(
                Math.max(0.002, Math.sin(theta) * innerR),
                Math.cos(theta) * innerR,
              ),
            );
          }
          // Close across rim and back to apex slightly offset
          return [...out, ...inner, out[0].clone()];
        })()
      : outerPts.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, widthSegs);
}

function mergeTwoGeometries(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const gA = a.index ? a.toNonIndexed() : a.clone();
  const gB = b.index ? b.toNonIndexed() : b.clone();
  if (!gA.getAttribute('normal')) gA.computeVertexNormals();
  if (!gB.getAttribute('normal')) gB.computeVertexNormals();

  const posA = gA.getAttribute('position').array as Float32Array;
  const posB = gB.getAttribute('position').array as Float32Array;
  const nrmA = gA.getAttribute('normal').array as Float32Array;
  const nrmB = gB.getAttribute('normal').array as Float32Array;

  const uvA = gA.getAttribute('uv')?.array as Float32Array | undefined;
  const uvB = gB.getAttribute('uv')?.array as Float32Array | undefined;
  const vCountA = posA.length / 3;
  const vCountB = posB.length / 3;

  const pos = new Float32Array(posA.length + posB.length);
  pos.set(posA, 0);
  pos.set(posB, posA.length);

  const nrm = new Float32Array(nrmA.length + nrmB.length);
  nrm.set(nrmA, 0);
  nrm.set(nrmB, nrmA.length);

  const uv = new Float32Array((vCountA + vCountB) * 2);
  if (uvA) uv.set(uvA, 0);
  if (uvB) uv.set(uvB, vCountA * 2);

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  gA.dispose();
  gB.dispose();
  return out;
}

function buildTubeWithCaps(part: ParametricPart, tubularSegs: number, radialSegs: number): THREE.BufferGeometry {
  const rawPts = part.points ?? [];
  const curvePts = rawPts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(curvePts, Boolean(part.closed), 'catmullrom', 0.45);
  const r = part.tubeRadius ?? part.radius ?? 0.03;
  const tube = new THREE.TubeGeometry(curve, tubularSegs, r, radialSegs, Boolean(part.closed));

  if (part.closed || part.capped === false) {
    return tube;
  }

  // Smooth rounded dome caps at both tube ends so open ends never look hollow
  const startPt = curve.getPoint(0);
  const endPt = curve.getPoint(1);
  const capA = new THREE.SphereGeometry(r, Math.max(10, Math.round(radialSegs * 0.75)), 8);
  capA.translate(startPt.x, startPt.y, startPt.z);
  const capB = new THREE.SphereGeometry(r, Math.max(10, Math.round(radialSegs * 0.75)), 8);
  capB.translate(endPt.x, endPt.y, endPt.z);

  const merged = mergeTwoGeometries(mergeTwoGeometries(tube, capA), capB);
  tube.dispose();
  capA.dispose();
  capB.dispose();
  return merged;
}

/**
 * Builds a solid thick-walled hollow machined tube with chamfered front/back lips
 * (ideal for camera lens barrels, bezels, rings, collars, and pipe fittings)
 * so you can look INSIDE the opening cleanly from any 3D angle.
 */
function buildThickHollowCylinderGeometry(
  rOuterTop: number,
  rOuterBottom: number,
  height: number,
  wall: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const hy = height * 0.5;
  const maxR = Math.max(rOuterTop, rOuterBottom);
  const w = clamp(wall, maxR * 0.06, Math.min(rOuterTop, rOuterBottom) * 0.42);
  const ch = Math.min(w * 0.35, height * 0.16, 0.018);

  const rIT = Math.max(0.01, rOuterTop - w);
  const rIB = Math.max(0.01, rOuterBottom - w);

  const pts = [
    new THREE.Vector2(rIB, -hy + ch),
    new THREE.Vector2(rIB + ch * 0.4, -hy),
    new THREE.Vector2(rOuterBottom - ch, -hy),
    new THREE.Vector2(rOuterBottom, -hy + ch),
    new THREE.Vector2(rOuterTop, hy - ch),
    new THREE.Vector2(rOuterTop - ch, hy),
    new THREE.Vector2(rIT + ch * 0.4, hy),
    new THREE.Vector2(rIT, hy - ch),
    new THREE.Vector2(rIB, -hy + ch),
  ];
  return new THREE.LatheGeometry(pts, radialSegs);
}

/**
 * Builds a machined cylinder with subtle top & bottom chamfers so dials, knobs,
 * shutter buttons, feet, and cylindrical bases catch realistic metallic rim glints.
 */
function buildBeveledCylinderGeometry(
  rt: number,
  rb: number,
  height: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const hy = height * 0.5;
  const ch = Math.min(Math.min(rt, rb) * 0.12, height * 0.18, 0.022);
  if (ch < 0.0025 || rt < 0.01 || rb < 0.01) {
    return new THREE.CylinderGeometry(rt, rb, height, radialSegs, 1, false);
  }
  const pts = [
    new THREE.Vector2(0.001, -hy),
    new THREE.Vector2(Math.max(0.005, rb - ch), -hy),
    new THREE.Vector2(rb, -hy + ch),
    new THREE.Vector2(rt, hy - ch),
    new THREE.Vector2(Math.max(0.005, rt - ch), hy),
    new THREE.Vector2(0.001, hy),
  ];
  return new THREE.LatheGeometry(pts, radialSegs);
}

/**
 * Adds physical 3D machined knurl/flute ridges directly to the outer silhouette
 * wall of a vertical-axis cylinder or hollow ring so knobs, shutter dials,
 * crowns, and lens focus rings catch genuine 3D specular edge highlights!
 */
function applyOuterRadialFlutes(
  geo: THREE.BufferGeometry,
  rOuterTop: number,
  rOuterBottom: number,
  height: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const maxR = Math.max(rOuterTop, rOuterBottom);
  if (!pos || maxR < 0.03) return geo;

  const flutes = Math.round(clamp(maxR * 170, 28, 64));
  const amp = Math.min(maxR * 0.028, 0.0085);
  const hy = height * 0.5;
  const yBand = hy * 0.88;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const t = clamp((y + hy) / Math.max(1e-4, height), 0, 1);
    const expectedOuter = rOuterBottom + (rOuterTop - rOuterBottom) * t;
    // Displace ONLY vertices sitting on the outer cylindrical wall (never inner bore or caps)
    if (r > expectedOuter * 0.94 && Math.abs(y) <= yBand) {
      const fade = 1 - Math.pow(Math.max(0, (Math.abs(y) - yBand * 0.82) / Math.max(1e-4, yBand * 0.18)), 2);
      const theta = Math.atan2(z, x);
      const ridge = Math.sin(theta * flutes) * amp * fade;
      const scale = (r + ridge) / r;
      pos.setXYZ(i, x * scale, y, z * scale);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates seamless 360-degree radial cylindrical UV wrapping in local Y-up space
 * so brushed metal streaks run lathe-turned around the circumference and diamond
 * knurling wraps cleanly with zero box-projection seams!
 */
function applyLocalCylindricalUvs(
  geo: THREE.BufferGeometry,
  circumferenceScale: number,
  heightScale: number,
): void {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (!pos || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (Math.atan2(z, x) / (Math.PI * 2) + 0.5) * circumferenceScale;
    const v = y * heightScale;
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

function createPartGeometry(part: ParametricPart, segFactor: number): THREE.BufferGeometry {
  const seg = (base: number, minVal = 12, maxVal = 96) =>
    Math.round(clamp(base * segFactor, minVal, maxVal));

  switch (part.kind) {
    case 'sphere': {
      const r = part.radius ?? 0.35;
      const wSeg = seg(part.segments ?? 40, 16, 72);
      const hSeg = seg((part.segments ?? 40) * 0.75, 12, 54);
      return new THREE.SphereGeometry(r, wSeg, hSeg);
    }

    case 'hemisphere': {
      const r = part.radius ?? 0.45;
      const wSeg = seg(part.segments ?? 48, 20, 84);
      const hSeg = seg(24, 12, 48);
      const thetaLen = degToRad(part.thetaLengthDeg ?? 90);
      const wall = part.wallThickness ?? Math.max(0.012, r * 0.045);
      return buildHollowHemisphereGeometry(r, wall, wSeg, hSeg, thetaLen);
    }

    case 'lathe': {
      const pts = part.profile ?? [
        [0.01, 0],
        [0.25, 0],
        [0.28, 0.25],
        [0.01, 0.25],
      ];
      const segs = seg(part.segments ?? 48, 20, 84);
      const lathePts = buildThickLathePoints(pts, part.wallThickness ?? 0);
      return new THREE.LatheGeometry(
        lathePts,
        segs,
        degToRad(part.phiStartDeg ?? 0),
        degToRad(part.phiLengthDeg ?? 360),
      );
    }

    case 'tube': {
      const tubularSegs = seg(part.segments ?? 48, 16, 96);
      const radialSegs = seg(part.radialSegments ?? 20, 10, 36);
      return buildTubeWithCaps(part, tubularSegs, radialSegs);
    }

    case 'cylinder': {
      const rt = part.radiusTop ?? part.radius ?? 0.25;
      const rb = part.radiusBottom ?? part.radius ?? 0.25;
      const h = part.height ?? 0.5;
      const nameL = part.name.toLowerCase();
      const isKnurled =
        part.material.surfaceFinish === 'knurled' ||
        /(?:^|[\s_-])(knurl|knurled|focus_ring|aperture_ring|shutter_dial|crown)(?:$|[\s_-])/.test(nameL);
      const radial = isKnurled
        ? Math.round(clamp(Math.max(rt, rb) * 340, 96, 160))
        : seg(part.radialSegments ?? part.segments ?? 52, 24, 96);
      const looksHollowRing =
        Boolean(part.openEnded) ||
        (/(?:^|[\s_-])(bezel|barrel|ring|collar|rim|hood|shroud|cuff)(?:$|[\s_-])/.test(nameL) &&
          !/lens_glass|front_glass|optic|baffle|button|dot|screw|o_ring/.test(nameL));

      let cylGeo: THREE.BufferGeometry;
      if (looksHollowRing && Math.min(rt, rb) >= 0.04) {
        const wall = part.wallThickness ?? Math.min(rt, rb) * 0.14;
        cylGeo = buildThickHollowCylinderGeometry(rt, rb, h, wall, radial);
      } else {
        cylGeo = buildBeveledCylinderGeometry(rt, rb, h, radial);
      }
      if (isKnurled && Math.max(rt, rb) >= 0.03) {
        cylGeo = applyOuterRadialFlutes(cylGeo, rt, rb, h);
      }
      const maxR = Math.max(rt, rb);
      const circScale = Math.max(1, Math.round((Math.PI * 2 * maxR) / 0.35));
      const hScale = 1 / 0.35;
      applyLocalCylindricalUvs(cylGeo, circScale, hScale);
      return cylGeo;
    }

    case 'cone': {
      const r = part.radiusBottom ?? part.radius ?? 0.25;
      const h = part.height ?? 0.5;
      const radial = seg(part.radialSegments ?? part.segments ?? 36, 12, 64);
      return new THREE.ConeGeometry(r, h, radial, 1, Boolean(part.openEnded));
    }

    case 'torus': {
      const r = part.radius ?? 0.3;
      const tr = part.tubeRadius ?? 0.06;
      const radial = seg(part.radialSegments ?? 24, 12, 40);
      const tubular = seg(part.segments ?? 56, 24, 96);
      return new THREE.TorusGeometry(r, tr, radial, tubular, degToRad(part.arcDeg ?? 360));
    }

    case 'capsule': {
      const r = part.radius ?? 0.14;
      const h = part.height ?? 0.36;
      const capSegs = seg(12, 6, 20);
      const radial = seg(part.radialSegments ?? 24, 12, 40);
      return new THREE.CapsuleGeometry(r, h, capSegs, radial);
    }

    case 'rounded_box': {
      const w = part.width ?? 0.5;
      const h = part.height ?? 0.5;
      const d = part.depth ?? 0.5;
      const maxBevel = Math.min(w, h, d) * 0.42;
      const bevel = clamp(part.bevelRadius ?? maxBevel * 0.2, 0.004, maxBevel);
      return new RoundedBoxGeometry(w, h, d, seg(4, 2, 6), bevel);
    }

    case 'box': {
      const w = part.width ?? 0.5;
      const h = part.height ?? 0.5;
      const d = part.depth ?? 0.5;
      return new THREE.BoxGeometry(w, h, d);
    }

    case 'extrude_poly': {
      const poly = part.polygon ?? [
        [-0.2, -0.2],
        [0.2, -0.2],
        [0.2, 0.2],
        [-0.2, 0.2],
      ];
      const shape = new THREE.Shape();
      shape.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) {
        shape.lineTo(poly[i][0], poly[i][1]);
      }
      shape.closePath();
      const depth = part.depth ?? part.height ?? 0.14;
      const bevelEnabled = (part.bevelThickness ?? 0.015) > 0.001;
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled,
        bevelThickness: part.bevelThickness ?? 0.015,
        bevelSize: part.bevelSize ?? 0.012,
        bevelSegments: seg(4, 2, 6),
        curveSegments: seg(20, 10, 36),
      });
      // Center extrusion thickness around local Z=0
      geo.translate(0, 0, -depth * 0.5);
      return geo;
    }
  }
}

function buildPartTransformMatrix(part: ParametricPart): THREE.Matrix4 {
  const pos = new THREE.Vector3(part.position[0], part.position[1], part.position[2]);
  const euler = new THREE.Euler(
    degToRad(part.rotationDeg[0]),
    degToRad(part.rotationDeg[1]),
    degToRad(part.rotationDeg[2]),
    'XYZ',
  );
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const scale = new THREE.Vector3(part.scale[0], part.scale[1], part.scale[2]);
  return new THREE.Matrix4().compose(pos, quat, scale);
}

function ensureGeometryArrays(geo: THREE.BufferGeometry): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array | Uint16Array;
} {
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  const uvAttr = geo.getAttribute('uv');

  const positions = new Float32Array(posAttr.array as Float32Array);
  const normals = new Float32Array(normAttr.array as Float32Array);
  const vertCount = positions.length / 3;

  let uvs: Float32Array;
  if (uvAttr) {
    uvs = new Float32Array(uvAttr.array as Float32Array);
  } else {
    uvs = new Float32Array(vertCount * 2);
  }

  let indices: Uint32Array | Uint16Array;
  if (geo.index) {
    const raw = geo.index.array;
    indices =
      vertCount < 65535
        ? new Uint16Array(raw)
        : new Uint32Array(raw);
  } else if (vertCount < 65535) {
    indices = new Uint16Array(vertCount);
    for (let i = 0; i < vertCount; i++) indices[i] = i;
  } else {
    indices = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) indices[i] = i;
  }

  // Ensure unit-length normals
  for (let i = 0; i < vertCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (len > 1e-6) {
      normals[o] /= len;
      normals[o + 1] /= len;
      normals[o + 2] /= len;
    } else {
      normals[o] = 0;
      normals[o + 1] = 1;
      normals[o + 2] = 0;
    }
  }

  return { positions, normals, uvs, indices };
}

function applyVariantToMaterial(
  mat: ParametricMaterial,
  variant: ParametricVariantProfile,
): ParametricMaterial {
  const isEmissive = Boolean(mat.emissiveHex && mat.emissiveIntensity > 0.05);
  return {
    ...mat,
    roughness: isEmissive ? mat.roughness : clamp(mat.roughness + variant.roughnessOffset, 0.04, 1),
    metallic: isEmissive ? mat.metallic : clamp(mat.metallic + variant.metallicOffset, 0, 1),
    clearcoat: isEmissive ? 0 : clamp(mat.clearcoat + variant.clearcoatBoost, 0, 1),
  };
}

/**
 * Builds a clean curved convex optical lens element (with radial front-facing UV
 * mapped [0..1]) so cameras, telescopes, binoculars, and headlights show crisp
 * multi-coated sapphire/amber glass optics with zero coplanar z-fighting.
 */
function buildCurvedLensGeometry(radius: number, depth: number, segments = 64): THREE.BufferGeometry {
  const rings = 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const thickness = Math.max(0.015, Math.min(depth, radius * 0.28));

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rad = t * radius;
    // Smooth spherical dome curvature facing +Z
    const z = thickness * Math.sqrt(Math.max(0, 1 - t * t * 0.92));
    // Analytical normal for dome surface
    const dzdr = t < 0.001 ? 0 : -(thickness * 0.92 * t) / Math.max(0.08, Math.sqrt(Math.max(0.001, 1 - t * t * 0.92)));
    for (let s = 0; s <= segments; s++) {
      const phi = (s / segments) * Math.PI * 2;
      const cos = Math.cos(phi);
      const sin = Math.sin(phi);
      const x = rad * cos;
      const y = rad * sin;
      positions.push(x, y, z);

      const nx = -dzdr * cos;
      const ny = -dzdr * sin;
      const nz = Math.max(0.15, radius);
      const len = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / len, ny / len, nz / len);

      uvs.push(0.5 + (x / Math.max(0.001, radius)) * 0.5, 0.5 - (y / Math.max(0.001, radius)) * 0.5);
    }
  }

  const stride = segments + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Generates uniform metric-scaled tri-planar box-projected UVs so tileable
 * procedural PBR textures (leatherette grain, brushed metal, knurling, wood,
 * fabric) render razor-sharp at identical physical scale on every part.
 */
function applyBoxProjectedUvs(
  positions: Float32Array,
  normals: Float32Array,
  repeatMeters: number,
): Float32Array {
  const count = positions.length / 3;
  const uvs = new Float32Array(count * 2);
  const scale = 1 / Math.max(0.08, repeatMeters);
  for (let i = 0; i < count; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const ax = Math.abs(normals[i * 3]);
    const ay = Math.abs(normals[i * 3 + 1]);
    const az = Math.abs(normals[i * 3 + 2]);
    if (ax >= ay && ax >= az) {
      uvs[i * 2] = pz * scale;
      uvs[i * 2 + 1] = py * scale;
    } else if (ay >= ax && ay >= az) {
      uvs[i * 2] = px * scale;
      uvs[i * 2 + 1] = pz * scale;
    } else {
      uvs[i * 2] = px * scale;
      uvs[i * 2 + 1] = py * scale;
    }
  }
  return uvs;
}

/**
 * Keeps bright metals (chrome, silver, steel, brushed aluminum) authentically
 * reflective instead of dull dark gray when an LLM underestimates specular sRGB values.
 */
function calibrateMaterialAppearance(
  partName: string,
  mat: ParametricMaterial,
  finish: SurfaceFinish,
): ParametricMaterial {
  const hint = `${partName} ${mat.name}`.toLowerCase();
  const c = new THREE.Color(mat.baseColorHex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  let adjustedHex = mat.baseColorHex;
  let metallic = mat.metallic;
  let roughness = mat.roughness;
  let clearcoat = mat.clearcoat;

  const explicitlyDark = /\b(black|dark|charcoal|gunmetal|obsidian|graphite|matte black|anodized black)\b/.test(hint);
  const looksSilverMetal =
    /\b(chrome|silver|steel|aluminum|aluminium|nickel|stainless|brushed metal|top plate|bottom plate|bezel|lug|lever)\b/.test(hint);

  if (looksSilverMetal && !explicitlyDark && metallic >= 0.55 && lum < 0.58) {
    // Gently brighten linear luminance to authentic gleaming brushed silver (#dfe4ea)
    const boost = Math.min(2.1, 0.72 / Math.max(0.18, lum));
    c.r = Math.min(0.92, c.r * boost);
    c.g = Math.min(0.93, c.g * boost);
    c.b = Math.min(0.95, c.b * boost);
    adjustedHex = `#${c.getHexString()}`;
    roughness = Math.min(roughness, 0.26);
  }

  if (finish === 'lens_glass') {
    metallic = 0.16;
    roughness = 0.05;
    clearcoat = 1.0;
  } else if (finish === 'glass') {
    metallic = Math.max(0.14, metallic);
    roughness = Math.min(0.08, roughness);
    clearcoat = 1.0;
  } else if (finish === 'leather') {
    metallic = Math.min(0.06, metallic);
    roughness = clamp(roughness, 0.52, 0.78);
  } else if (finish === 'ceramic' && clearcoat < 0.35) {
    clearcoat = 0.75;
  }

  return {
    ...mat,
    baseColorHex: adjustedHex,
    metallic,
    roughness,
    clearcoat,
    surfaceFinish: finish,
  };
}

/**
 * Compiles a validated ParametricBlueprint into a smooth, grounded, multi-material
 * binary GLB with embedded procedural PBR textures (normal, metallicRoughness, albedo),
 * clean hard-edge normals, and anti-z-fighting optics + a merged IndexedMesh
 * for OBJ, STL, and USDZ exports and reference silhouette scoring.
 */
export async function buildGlbFromParametricBlueprint(
  blueprint: ParametricBlueprint,
  options: {
    preset?: MeshQualityPreset;
    variant?: ParametricVariantProfile;
    targetMaxDim?: number;
    /** Optional cleaned cutout PNG for viewpoint-locked Z-buffered front photo projection */
    bgRemovedPng?: Buffer;
  } = {},
): Promise<BuiltParametricGlb> {
  const preset = options.preset ?? 'standard';
  const variant = options.variant ?? PARAMETRIC_VARIANT_PROFILES[0];
  const targetMaxDim = options.targetMaxDim ?? 1.65;
  const segFactor = presetSegmentScale(preset) * variant.segmentMultiplier;

  interface BuiltPart {
    name: string;
    geometry: THREE.BufferGeometry;
    material: ParametricMaterial;
    finish: SurfaceFinish;
    isLensDome: boolean;
    keepLocalUv: boolean;
  }

  const builtParts: BuiltPart[] = [];
  const compositeBox = new THREE.Box3();

  /**
   * Universal geometric sanity & seating post-processor:
   * 1) Seats optical `lens_glass` elements cleanly just inside the front rim/bezel
   *    (never buried behind an opaque baffle or floating in front of its barrel!).
   * 2) Adds a dark matte anti-glare inner baffle disc behind any optical lens that
   *    sits inside a hollow barrel without one, preventing see-through holes.
   * 3) Ensures flat front accents/windows/badges sit proud of the body front face.
   */
  const workingParts: ParametricPart[] = blueprint.parts.map((p) => ({
    ...p,
    position: [...p.position] as [number, number, number],
    rotationDeg: [...p.rotationDeg] as [number, number, number],
    scale: [...p.scale] as [number, number, number],
    material: { ...p.material },
  }));

  const bodyCandidates = workingParts.filter(
    (p) =>
      (p.kind === 'rounded_box' || p.kind === 'box') &&
      (p.width ?? 0) >= 0.5 &&
      (p.depth ?? 0) >= 0.15,
  );
  const frontBodyZ =
    bodyCandidates.length > 0
      ? Math.max(...bodyCandidates.map((b) => b.position[2] + (b.depth ?? 0) * 0.5))
      : null;

  const lensRingParts = workingParts.filter(
    (p) =>
      p.kind === 'cylinder' &&
      /(?:^|[\s_-])(barrel|bezel|rim|collar|focus_ring|aperture_ring|lens_ring)(?:$|[\s_-])/.test(
        p.name.toLowerCase(),
      ),
  );
  const hasBaffle = workingParts.some((p) => /baffle|inner_dark|aperture_plate/.test(p.name.toLowerCase()));
  const lensGlassParts = workingParts.filter(
    (p) => inferSurfaceFinish(p.name, p.material) === 'lens_glass',
  );

  for (const lensPart of lensGlassParts) {
    if (lensRingParts.length > 0) {
      // Find the concentric barrel/rim ring nearest in X/Y
      let bestRing = lensRingParts[0];
      let bestDist = Infinity;
      let maxFrontZ = -Infinity;
      for (const ring of lensRingParts) {
        const dxy = Math.hypot(ring.position[0] - lensPart.position[0], ring.position[1] - lensPart.position[1]);
        if (dxy < bestDist) {
          bestDist = dxy;
          bestRing = ring;
        }
        if (dxy < 0.25) {
          const ringHalfLen = Math.abs(Math.sin(degToRad(ring.rotationDeg[0]))) > 0.5
            ? (ring.height ?? 0.1) * 0.5
            : (ring.depth ?? 0.05) * 0.5;
          maxFrontZ = Math.max(maxFrontZ, ring.position[2] + ringHalfLen);
        }
      }
      if (bestDist < 0.22 && Number.isFinite(maxFrontZ)) {
        // Snap lens cleanly on the barrel optical axis, recessed 0.018 units inside front chamfer lip
        lensPart.position[0] = bestRing.position[0];
        lensPart.position[1] = bestRing.position[1];
        lensPart.position[2] = Math.max(lensPart.position[2], maxFrontZ - 0.042);

        const maxInnerR = Math.min(
          lensPart.radiusTop ?? lensPart.radius ?? 0.22,
          (bestRing.radiusTop ?? bestRing.radius ?? 0.28) * 0.86,
        );
        lensPart.radiusTop = maxInnerR;
        lensPart.radiusBottom = maxInnerR;
        lensPart.radius = maxInnerR;

        if (!hasBaffle) {
          workingParts.push({
            name: 'lens_inner_baffle',
            kind: 'cylinder',
            position: [bestRing.position[0], bestRing.position[1], lensPart.position[2] - 0.045],
            rotationDeg: [90, 0, 0],
            scale: [1, 1, 1],
            radiusTop: maxInnerR * 1.04,
            radiusBottom: maxInnerR * 1.04,
            height: 0.025,
            radialSegments: 40,
            material: {
              name: 'Optical Matte Baffle',
              baseColorHex: '#0f1115',
              metallic: 0.12,
              roughness: 0.88,
              emissiveIntensity: 0,
              opacity: 1,
              doubleSided: true,
              clearcoat: 0,
              surfaceFinish: 'matte_paint',
            },
          });
        }
      }
    }
  }

  if (frontBodyZ !== null) {
    for (const p of workingParts) {
      const pLower = p.name.toLowerCase();
      const isFrontDetail =
        /(?:^|[\s_-])(viewfinder|window|rangefinder|frameline|red_dot|dot|logo|badge|screen|display|emblem)(?:$|[\s_-])/.test(
          pLower,
        );
      if (isFrontDetail && (p.kind === 'box' || p.kind === 'rounded_box' || p.kind === 'cylinder')) {
        const halfD =
          p.kind === 'cylinder'
            ? (p.height ?? 0.02) * 0.5
            : (p.depth ?? 0.02) * 0.5;
        const currentFront = p.position[2] + halfD;
        if (currentFront <= frontBodyZ + 0.008) {
          p.position[2] = frontBodyZ + 0.012 - halfD + 0.004;
        }
      }
    }
  }

  for (const part of workingParts) {
    const finish = inferSurfaceFinish(part.name, part.material);
    const calibratedMat = calibrateMaterialAppearance(
      part.name,
      applyVariantToMaterial(part.material, variant),
      finish,
    );

    let geo: THREE.BufferGeometry;
    let isLensDome = false;
    const keepLocalCylindricalUv = part.kind === 'cylinder' || part.kind === 'cone';

    if (finish === 'lens_glass') {
      // Render optical camera lenses as a crisp convex dome facing +Z with zero coplanar z-fighting
      const opticRadius = part.radiusTop ?? part.radiusBottom ?? part.radius ?? 0.22;
      const opticDepth = Math.min(part.height ?? part.depth ?? 0.06, opticRadius * 0.34);
      geo = buildCurvedLensGeometry(opticRadius, opticDepth, Math.round(clamp(64 * segFactor, 36, 84)));
      const rx = Math.abs(part.rotationDeg[0]);
      const ry = Math.abs(part.rotationDeg[1]);
      const adjustedPart: ParametricPart =
        part.kind === 'cylinder' && Math.abs(rx - 90) < 15 && ry < 15
          ? {
              ...part,
              rotationDeg: [0, part.rotationDeg[1], part.rotationDeg[2]],
              position: [part.position[0], part.position[1], part.position[2] + 0.014],
            }
          : {
              ...part,
              position: [part.position[0], part.position[1], part.position[2] + 0.012],
            };
      geo.applyMatrix4(buildPartTransformMatrix(adjustedPart));
      isLensDome = true;
    } else {
      geo = createPartGeometry(part, segFactor);
      const pLower = part.name.toLowerCase();
      const needsProudNudge =
        finish === 'glass' ||
        /\b(window|viewfinder|badge|dot|logo|screen|display|button|plate_front|trim)\b/.test(pLower);
      const adjustedPart: ParametricPart =
        needsProudNudge && (part.kind === 'box' || part.kind === 'rounded_box' || part.kind === 'cylinder')
          ? {
              ...part,
              position: [part.position[0], part.position[1], part.position[2] + 0.008],
            }
          : part;
      geo.applyMatrix4(buildPartTransformMatrix(adjustedPart));
      // Preserve native split hard-edge normals on cylinders/boxes & recomputed flute normals
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
    }

    geo.computeBoundingBox();
    if (geo.boundingBox && !geo.boundingBox.isEmpty()) {
      compositeBox.union(geo.boundingBox);
    }
    builtParts.push({
      name: part.name,
      geometry: geo,
      material: calibratedMat,
      finish,
      isLensDome,
      keepLocalUv: keepLocalCylindricalUv,
    });
  }

  if (builtParts.length === 0 || compositeBox.isEmpty()) {
    throw new Error('Parametric blueprint produced no geometry.');
  }

  // Uniformly normalize: max dimension -> targetMaxDim, center X/Z at 0, ground min.y -> 0
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  compositeBox.getSize(size);
  compositeBox.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetMaxDim / maxDim;
  const shiftX = -center.x * scale;
  const shiftY = -compositeBox.min.y * scale;
  const shiftZ = -center.z * scale;

  const normMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(shiftX, shiftY, shiftZ),
    new THREE.Quaternion(),
    new THREE.Vector3(scale, scale, scale),
  );

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let totalVertices = 0;
  let totalTriangles = 0;

  const mergedPositions: number[] = [];
  const mergedNormals: number[] = [];
  const mergedUvs: number[] = [];
  const mergedIndices: number[] = [];
  let vertexOffset = 0;

  const doc = new Document();
  const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);
  const emissiveExt = doc.createExtension(KHRMaterialsEmissiveStrength);
  const binBuffer = doc.createBuffer('geometry');
  const scene = doc.createScene(blueprint.name);
  const rootNode = doc.createNode(blueprint.name);
  scene.addChild(rootNode);

  const matCache = new Map<string, ReturnType<Document['createMaterial']>>();
  const texCache = new Map<string, {
    albedoTex?: ReturnType<Document['createTexture']>;
    normalTex?: ReturnType<Document['createTexture']>;
    mrTex?: ReturnType<Document['createTexture']>;
    normalScale: number;
    repeatMeters: number;
    overrideBaseColorWhite?: boolean;
  }>();

  // Normalize every part first & prepare arrays for optional viewpoint-locked photo projection
  interface NormalizedPartData {
    bp: BuiltPart;
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    indices: Uint16Array | Uint32Array;
  }
  const normalizedParts: NormalizedPartData[] = [];
  for (let i = 0; i < builtParts.length; i++) {
    const bp = builtParts[i];
    bp.geometry.applyMatrix4(normMatrix);
    if (!bp.geometry.getAttribute('normal')) {
      bp.geometry.computeVertexNormals();
    }
    bp.geometry.computeBoundingBox();
    const raw = ensureGeometryArrays(bp.geometry);
    normalizedParts.push({
      bp,
      positions: raw.positions,
      normals: raw.normals,
      uvs: raw.uvs,
      indices: raw.indices,
    });
  }

  // Run Z-buffered viewpoint-locked photo projection when a clean cutout PNG is provided
  const projection = options.bgRemovedPng
    ? await computePhotoProjectionOntoParts(
        options.bgRemovedPng,
        normalizedParts.map((np) => ({
          positions: np.positions,
          normals: np.normals,
          indices: np.indices,
          skipProjection:
            Boolean(np.bp.material.emissiveHex && np.bp.material.emissiveIntensity > 0.25) ||
            np.bp.material.opacity < 0.85,
        })),
        blueprint.photoCamera ?? { yawDeg: 0, pitchDeg: 6 },
      )
    : null;

  const sharedPhotoAlbedoTex = projection
    ? doc
        .createTexture('photo_projected_albedo')
        .setImage(new Uint8Array(projection.albedoPng))
        .setMimeType('image/png')
    : null;
  const sharedPhotoNormalTex = projection
    ? doc
        .createTexture('photo_projected_normal')
        .setImage(new Uint8Array(projection.normalPng))
        .setMimeType('image/png')
    : null;
  const photoMatCache = new Map<string, ReturnType<Document['createMaterial']>>();

  for (let i = 0; i < normalizedParts.length; i++) {
    const { bp, positions, normals, indices } = normalizedParts[i];
    let { uvs } = normalizedParts[i];
    const vCount = positions.length / 3;
    const tCount = Math.floor(indices.length / 3);
    totalVertices += vCount;
    totalTriangles += tCount;

    const m = bp.material;
    const texKey = `${bp.finish}|${Math.round(m.metallic * 20)}|${Math.round(m.roughness * 20)}`;
    let gltfTexBundle = texCache.get(texKey);
    if (!gltfTexBundle) {
      const pbr = await getProceduralPbrTextures(bp.finish, m.metallic, m.roughness);
      if (pbr) {
        const albedoTex = pbr.albedoPng
          ? doc.createTexture(`${bp.finish}_albedo`).setImage(new Uint8Array(pbr.albedoPng)).setMimeType('image/png')
          : undefined;
        const normalTex = pbr.normalPng
          ? doc.createTexture(`${bp.finish}_normal`).setImage(new Uint8Array(pbr.normalPng)).setMimeType('image/png')
          : undefined;
        const mrTex = pbr.mrPng
          ? doc.createTexture(`${bp.finish}_mr`).setImage(new Uint8Array(pbr.mrPng)).setMimeType('image/png')
          : undefined;
        gltfTexBundle = {
          albedoTex,
          normalTex,
          mrTex,
          normalScale: pbr.normalScale,
          repeatMeters: pbr.repeatMeters,
          overrideBaseColorWhite: pbr.overrideBaseColorWhite,
        };
      } else {
        gltfTexBundle = { normalScale: 0, repeatMeters: 0.5 };
      }
      texCache.set(texKey, gltfTexBundle);
    }

    // Apply uniform metric tri-planar box-projected UVs for planar/box parts,
    // while preserving seamless 360° cylindrical UVs on barrels/rings/dials and radial optical UVs on lenses!
    if (
      !bp.isLensDome &&
      !bp.keepLocalUv &&
      bp.finish !== 'glass' &&
      bp.finish !== 'smooth' &&
      gltfTexBundle.normalTex
    ) {
      uvs = applyBoxProjectedUvs(positions, normals, gltfTexBundle.repeatMeters);
    }

    for (let v = 0; v < vCount; v++) {
      const px = positions[v * 3];
      const py = positions[v * 3 + 1];
      const pz = positions[v * 3 + 2];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;

      mergedPositions.push(px, py, pz);
      mergedNormals.push(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
      mergedUvs.push(uvs[v * 2], uvs[v * 2 + 1]);
    }
    for (let k = 0; k < indices.length; k++) {
      mergedIndices.push(indices[k] + vertexOffset);
    }
    vertexOffset += vCount;

    const matKey = JSON.stringify({
      c: m.baseColorHex,
      mt: m.metallic.toFixed(2),
      r: m.roughness.toFixed(2),
      e: m.emissiveHex ?? '',
      ei: m.emissiveIntensity.toFixed(2),
      o: m.opacity.toFixed(2),
      ds: m.doubleSided,
      cc: m.clearcoat.toFixed(2),
      f: bp.finish,
    });

    let gltfMat = matCache.get(matKey);
    if (!gltfMat) {
      const [cr, cg, cb] = gltfTexBundle.overrideBaseColorWhite
        ? [1, 1, 1]
        : hexToLinearRgb(m.baseColorHex);
      const hasMrTex = Boolean(gltfTexBundle.mrTex);
      gltfMat = doc
        .createMaterial(m.name)
        .setBaseColorFactor([cr, cg, cb, m.opacity])
        .setMetallicFactor(hasMrTex ? 1.0 : m.metallic)
        .setRoughnessFactor(hasMrTex ? 1.0 : m.roughness)
        .setDoubleSided(m.doubleSided || m.opacity < 0.99);

      if (gltfTexBundle.albedoTex) {
        gltfMat.setBaseColorTexture(gltfTexBundle.albedoTex);
      }
      if (gltfTexBundle.normalTex && gltfTexBundle.normalScale > 0) {
        gltfMat.setNormalTexture(gltfTexBundle.normalTex);
        gltfMat.setNormalScale(gltfTexBundle.normalScale);
      }
      if (gltfTexBundle.mrTex) {
        gltfMat.setMetallicRoughnessTexture(gltfTexBundle.mrTex);
      }

      if (m.opacity < 0.99) {
        gltfMat.setAlphaMode('BLEND');
      }

      if (m.emissiveHex && m.emissiveIntensity > 0.01) {
        const [er, eg, eb] = hexToLinearRgb(m.emissiveHex);
        gltfMat.setEmissiveFactor([er, eg, eb]);
        const strength = emissiveExt.createEmissiveStrength().setEmissiveStrength(m.emissiveIntensity);
        gltfMat.setExtension('KHR_materials_emissive_strength', strength);
      }

      if (m.clearcoat > 0.04) {
        const cc = clearcoatExt
          .createClearcoat()
          .setClearcoatFactor(m.clearcoat)
          .setClearcoatRoughnessFactor(clamp(m.roughness * 0.4, 0.04, 0.3));
        gltfMat.setExtension('KHR_materials_clearcoat', cc);
      }

      matCache.set(matKey, gltfMat);
    }

    const posAcc = doc.createAccessor(`${bp.name}_pos`).setType('VEC3').setArray(positions).setBuffer(binBuffer);
    const nrmAcc = doc.createAccessor(`${bp.name}_nrm`).setType('VEC3').setArray(normals).setBuffer(binBuffer);
    const gMesh = doc.createMesh(bp.name);
    const split = projection?.splits[i];

    if (split && split.projectedIndices.length > 0 && sharedPhotoAlbedoTex && sharedPhotoNormalTex) {
      // Unoccluded camera-facing triangles receive exact sharpened photo details + subtle Sobel micro-normal!
      const pUvAcc = doc.createAccessor(`${bp.name}_puv`).setType('VEC2').setArray(split.projectedUvs).setBuffer(binBuffer);
      const pIdxAcc = doc.createAccessor(`${bp.name}_pidx`).setType('SCALAR').setArray(split.projectedIndices).setBuffer(binBuffer);

      const pMatKey = `${bp.finish}|${m.metallic.toFixed(1)}|${m.roughness.toFixed(1)}|${m.clearcoat.toFixed(1)}`;
      let photoMat = photoMatCache.get(pMatKey);
      if (!photoMat) {
        const isOptic = bp.finish === 'lens_glass' || bp.finish === 'glass';
        const effMetallic = isOptic ? 0.12 : clamp(m.metallic * 0.78, 0.0, 0.84);
        const effRough = isOptic ? 0.05 : clamp(m.roughness, 0.16, 0.82);
        photoMat = doc
          .createMaterial(`Photo_${m.name}`)
          .setBaseColorFactor([1, 1, 1, 1])
          .setBaseColorTexture(sharedPhotoAlbedoTex)
          .setNormalTexture(sharedPhotoNormalTex)
          .setNormalScale(isOptic ? 0.14 : 0.44)
          .setMetallicFactor(effMetallic)
          .setRoughnessFactor(effRough)
          .setDoubleSided(m.doubleSided);

        const ccFactor = isOptic ? 1.0 : Math.max(m.clearcoat, bp.finish === 'ceramic' ? 0.72 : 0.14);
        if (ccFactor > 0.04) {
          const cc = clearcoatExt
            .createClearcoat()
            .setClearcoatFactor(ccFactor)
            .setClearcoatRoughnessFactor(isOptic ? 0.04 : 0.22);
          photoMat.setExtension('KHR_materials_clearcoat', cc);
        }
        photoMatCache.set(pMatKey, photoMat);
      }

      const photoPrim = doc
        .createPrimitive()
        .setAttribute('POSITION', posAcc)
        .setAttribute('NORMAL', nrmAcc)
        .setAttribute('TEXCOORD_0', pUvAcc)
        .setIndices(pIdxAcc)
        .setMaterial(photoMat);
      gMesh.addPrimitive(photoPrim);

      if (split.fallbackIndices.length > 0) {
        const uvAcc = doc.createAccessor(`${bp.name}_uv`).setType('VEC2').setArray(uvs).setBuffer(binBuffer);
        const fIdxAcc = doc.createAccessor(`${bp.name}_fidx`).setType('SCALAR').setArray(split.fallbackIndices).setBuffer(binBuffer);
        const fallbackPrim = doc
          .createPrimitive()
          .setAttribute('POSITION', posAcc)
          .setAttribute('NORMAL', nrmAcc)
          .setAttribute('TEXCOORD_0', uvAcc)
          .setIndices(fIdxAcc)
          .setMaterial(gltfMat);
        gMesh.addPrimitive(fallbackPrim);
      }
    } else {
      const uvAcc = doc.createAccessor(`${bp.name}_uv`).setType('VEC2').setArray(uvs).setBuffer(binBuffer);
      const idxAcc = doc.createAccessor(`${bp.name}_idx`).setType('SCALAR').setArray(indices).setBuffer(binBuffer);
      const prim = doc
        .createPrimitive()
        .setAttribute('POSITION', posAcc)
        .setAttribute('NORMAL', nrmAcc)
        .setAttribute('TEXCOORD_0', uvAcc)
        .setIndices(idxAcc)
        .setMaterial(gltfMat);
      gMesh.addPrimitive(prim);
    }

    const node = doc.createNode(bp.name).setMesh(gMesh);
    rootNode.addChild(node);
    bp.geometry.dispose();
  }

  // Rewrite merged UVs to normalized front-view [0..1] projections for silhouette IoU scoring
  const spanX = Math.max(0.001, maxX - minX);
  const spanY = Math.max(0.001, maxY - minY);
  const maxSpan = Math.max(spanX, spanY);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const finalMergedUvs = new Float32Array(mergedUvs.length);
  for (let v = 0; v < vertexOffset; v++) {
    const px = mergedPositions[v * 3];
    const py = mergedPositions[v * 3 + 1];
    finalMergedUvs[v * 2] = clamp(0.5 + (px - midX) / maxSpan, 0, 1);
    finalMergedUvs[v * 2 + 1] = clamp(0.5 - (py - midY) / maxSpan, 0, 1);
  }

  const io = new NodeIO().registerExtensions([KHRMaterialsClearcoat, KHRMaterialsEmissiveStrength]);
  const glbBytes = await io.writeBinary(doc);
  const glbBuffer = Buffer.from(glbBytes);

  return {
    glbBuffer,
    mergedMesh: {
      positions: new Float32Array(mergedPositions),
      normals: new Float32Array(mergedNormals),
      uvs: finalMergedUvs,
      indices: new Uint32Array(mergedIndices),
    },
    stats: {
      vertices: totalVertices,
      triangles: totalTriangles,
      byteSize: glbBuffer.byteLength,
      format: 'glb',
      width: Math.round((maxX - minX) * 100) / 100,
      height: Math.round((maxY - minY) * 100) / 100,
      depth: Math.round((maxZ - minZ) * 100) / 100,
    },
    partCount: builtParts.length,
    photoProjection: projection
      ? {
          applied: true,
          silhouetteIoU: projection.silhouetteIoU,
          projectedTriangleRatio: projection.projectedTriangleRatio,
          lockedYawDeg: projection.lockedYawDeg,
          lockedPitchDeg: projection.lockedPitchDeg,
        }
      : {
          applied: false,
          silhouetteIoU: 0,
          projectedTriangleRatio: 0,
          lockedYawDeg: 0,
          lockedPitchDeg: 0,
        },
  };
}
