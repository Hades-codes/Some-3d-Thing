import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { normalizeParametricBlueprint } from '../src/shared/parametric3d.ts';
import {
  buildGlbFromParametricBlueprint,
  PARAMETRIC_VARIANT_PROFILES,
} from '../server/parametricGlbBuilder.ts';
import { removeBackgroundLocal } from '../server/imageProcessor.ts';
import { buildGlbFromCutout } from '../server/glbBuilder.ts';
import { exportMeshToObj, exportMeshToStl, exportMeshToUsdz } from '../server/exporters.ts';
import { TARGET_MAX_BYTES } from '../server/meshProcessor.ts';

const DOME_LAMP_BLUEPRINT = {
  name: 'Dome Desk Lamp',
  category: 'lighting',
  symmetry: 'bilateral_x' as const,
  description:
    'Matte black spun dome shade with warm glowing bulb, curved brushed brass arm, pivot joint, and weighted cylindrical base.',
  parts: [
    {
      name: 'base',
      kind: 'cylinder',
      position: [0, 0.06, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
      radiusTop: 0.28,
      radiusBottom: 0.3,
      height: 0.12,
      material: {
        name: 'Matte Black Base',
        baseColorHex: '#202226',
        metallic: 0.38,
        roughness: 0.56,
        opacity: 1,
        doubleSided: false,
        clearcoat: 0,
        emissiveIntensity: 0,
      },
    },
    {
      name: 'pivot_stem',
      kind: 'cylinder',
      position: [0, 0.16, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
      radiusTop: 0.032,
      radiusBottom: 0.044,
      height: 0.1,
      material: {
        name: 'Brushed Brass',
        baseColorHex: '#c6a15b',
        metallic: 0.9,
        roughness: 0.24,
        opacity: 1,
        doubleSided: false,
        clearcoat: 0,
        emissiveIntensity: 0,
      },
    },
    {
      name: 'pivot_ball',
      kind: 'sphere',
      position: [0, 0.23, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
      radius: 0.056,
      material: {
        name: 'Brushed Brass',
        baseColorHex: '#c6a15b',
        metallic: 0.9,
        roughness: 0.24,
        opacity: 1,
        doubleSided: false,
        clearcoat: 0,
        emissiveIntensity: 0,
      },
    },
    {
      name: 'curved_arm',
      kind: 'tube',
      position: [0, 0, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
      tubeRadius: 0.022,
      capped: true,
      points: [
        [0, 0.23, 0],
        [0.14, 0.52, 0],
        [0.34, 0.98, 0],
        [0.31, 1.24, 0],
        [0.08, 1.38, 0],
        [-0.08, 1.35, 0],
      ],
      material: {
        name: 'Brushed Brass',
        baseColorHex: '#c6a15b',
        metallic: 0.9,
        roughness: 0.24,
        opacity: 1,
        doubleSided: false,
        clearcoat: 0,
        emissiveIntensity: 0,
      },
    },
    {
      name: 'dome_shade',
      kind: 'hemisphere',
      position: [-0.22, 1.04, 0],
      rotationDeg: [0, 0, 14],
      scale: [1, 1, 1],
      radius: 0.36,
      wallThickness: 0.02,
      thetaLengthDeg: 95,
      material: {
        name: 'Matte Black Shade',
        baseColorHex: '#202226',
        metallic: 0.35,
        roughness: 0.58,
        opacity: 1,
        doubleSided: true,
        clearcoat: 0,
        emissiveIntensity: 0,
      },
    },
    {
      name: 'glowing_bulb',
      kind: 'sphere',
      position: [-0.22, 1.02, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 0.85, 1],
      radius: 0.095,
      material: {
        name: 'Warm Bulb',
        baseColorHex: '#fff4d6',
        metallic: 0,
        roughness: 0.2,
        emissiveHex: '#ffdfa0',
        emissiveIntensity: 2.8,
        opacity: 1,
        doubleSided: false,
        clearcoat: 0,
      },
    },
  ],
};

describe('Parametric 3D Accuracy Engine', () => {
  it('sanitizes valid & noisy parametric blueprints strictly without eval', () => {
    const bp = normalizeParametricBlueprint({
      name: 'Test Lamp',
      parts: [
        ...DOME_LAMP_BLUEPRINT.parts,
        { name: 'broken_tube', kind: 'tube', points: [[0, 0, 0]], material: {} },
        { name: 'unknown_kind', kind: 'eval_js', material: {} },
      ],
    });
    assert.equal(bp.parts.length, DOME_LAMP_BLUEPRINT.parts.length);
    assert.equal(bp.parts.some((p) => p.kind === 'tube'), true);
    assert.equal(bp.parts.some((p) => p.name === 'broken_tube'), false);
    assert.equal(bp.parts.some((p) => p.name === 'unknown_kind'), false);
  });

  it('compiles a multi-part Dome Lamp blueprint into a grounded multi-material GLB + OBJ/STL/USDZ', async () => {
    const bp = normalizeParametricBlueprint(DOME_LAMP_BLUEPRINT);
    const built = await buildGlbFromParametricBlueprint(bp, {
      preset: 'high',
      variant: PARAMETRIC_VARIANT_PROFILES[0],
    });

    // Valid binary GLB header (glTF v2)
    assert.equal(built.glbBuffer.readUInt32LE(0), 0x46546c67);
    assert.equal(built.glbBuffer.readUInt32LE(4), 2);
    assert.ok(built.glbBuffer.byteLength < TARGET_MAX_BYTES);
    assert.equal(built.partCount, 6);
    assert.ok(built.stats.triangles > 2500);

    // Check grounded min.y === 0 and no NaN positions
    let minY = Infinity;
    const pos = built.mergedMesh.positions;
    for (let i = 0; i < pos.length; i += 3) {
      assert.ok(Number.isFinite(pos[i]));
      assert.ok(Number.isFinite(pos[i + 1]));
      assert.ok(Number.isFinite(pos[i + 2]));
      if (pos[i + 1] < minY) minY = pos[i + 1];
    }
    assert.ok(Math.abs(minY) < 0.01, `expected minY ~ 0, got ${minY}`);

    // Export formats work seamlessly
    const obj = exportMeshToObj(built.mergedMesh, 'dome_lamp');
    const stl = exportMeshToStl(built.mergedMesh);
    const usdz = exportMeshToUsdz(built.mergedMesh);
    assert.ok(obj.byteLength > 1000);
    assert.ok(stl.byteLength > 1000);
    assert.ok(usdz.byteLength > 500);
  });

  it('strips trapped interior background pockets and floor power-cord whiskers from the Dome Lamp photo', async () => {
    const lampPath = path.resolve(
      process.cwd(),
      'src/assets/images/sample_desk_lamp_1797682521840.jpg',
    );
    const lampBuf = fs.readFileSync(lampPath);
    const cutout = await removeBackgroundLocal(lampBuf);

    const { data, info } = await sharp(cutout.bgRemovedPng)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Confirm foreground coverage is compact (no huge trapped gray rectangle!)
    assert.ok(cutout.foregroundCoverage > 0.05 && cutout.foregroundCoverage < 0.55);

    // Rightmost lower edge columns should be cleared (stray cord whisker removed)
    const cordStartY = Math.floor(info.height * 0.68);
    let rightEdgeOpaque = 0;
    for (let y = cordStartY; y < info.height; y++) {
      const idx = (y * info.width + (info.width - 2)) * 4 + 3;
      if (data[idx] > 120) rightEdgeOpaque++;
    }
    assert.equal(rightEdgeOpaque, 0, 'expected right-edge power cord whisker to be stripped');

    // Fallback smooth contour builder still produces a clean valid GLB
    const fallbackGlb = await buildGlbFromCutout(cutout.bgRemovedPng);
    assert.equal(fallbackGlb.glbBuffer.readUInt32LE(0), 0x46546c67);
    assert.ok(fallbackGlb.stats.triangles > 500);
  });

  it('preserves silver camera top plate and cream ceramic vase silhouette via Sobel edge barriers', async () => {
    const camPath = path.resolve(
      process.cwd(),
      'src/assets/images/sample_vintage_camera_1797682521175.jpg',
    );
    const camCutout = await removeBackgroundLocal(fs.readFileSync(camPath));
    assert.ok(camCutout.foregroundCoverage > 0.36, `camera coverage too low: ${camCutout.foregroundCoverage}`);

    const { data: camData, info: camInfo } = await sharp(camCutout.bgRemovedPng)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Confirm center of the silver chrome top plate (~36-42% down, 35-70% across) has zero eaten-out hole
    let topPlateOpaque = 0;
    let topPlateTotal = 0;
    for (let y = Math.floor(camInfo.height * 0.36); y < Math.floor(camInfo.height * 0.44); y++) {
      for (let x = Math.floor(camInfo.width * 0.35); x < Math.floor(camInfo.width * 0.72); x++) {
        topPlateTotal++;
        if (camData[(y * camInfo.width + x) * 4 + 3] > 180) topPlateOpaque++;
      }
    }
    assert.ok(
      topPlateOpaque / topPlateTotal > 0.96,
      `camera silver top plate eroded: ${topPlateOpaque}/${topPlateTotal}`,
    );

    const vasePath = path.resolve(
      process.cwd(),
      'src/assets/images/sample_ceramic_vase_1797682520803.jpg',
    );
    const vaseCutout = await removeBackgroundLocal(fs.readFileSync(vasePath));
    assert.ok(vaseCutout.foregroundCoverage > 0.14, `vase coverage too low: ${vaseCutout.foregroundCoverage}`);
  });

  it('embeds procedural PBR textures (leather, brushed metal, knurled, multi-coated lens_glass) into compact GLBs', async () => {
    const bp = normalizeParametricBlueprint({
      name: 'Rangefinder Camera',
      category: 'camera',
      symmetry: 'none',
      description: 'Multi-material camera with leatherette grip, brushed silver top plate, knurled dial, and optical lens.',
      parts: [
        {
          name: 'body_leather',
          kind: 'rounded_box',
          position: [0, 0.45, 0],
          width: 1.4,
          height: 0.72,
          depth: 0.36,
          bevelRadius: 0.04,
          material: {
            name: 'Black Pebbled Leatherette',
            baseColorHex: '#181a1d',
            metallic: 0.02,
            roughness: 0.65,
            surfaceFinish: 'leather',
          },
        },
        {
          name: 'top_plate_chrome',
          kind: 'rounded_box',
          position: [0, 0.88, 0],
          width: 1.4,
          height: 0.24,
          depth: 0.36,
          bevelRadius: 0.03,
          material: {
            name: 'Brushed Silver Chrome',
            baseColorHex: '#8d9299', // intentionally dim to verify brightness lift!
            metallic: 0.94,
            roughness: 0.22,
            surfaceFinish: 'brushed_metal',
          },
        },
        {
          name: 'shutter_dial',
          kind: 'cylinder',
          position: [-0.36, 1.04, 0],
          radiusTop: 0.12,
          radiusBottom: 0.12,
          height: 0.1,
          material: {
            name: 'Knurled Dial',
            baseColorHex: '#d9dde3',
            metallic: 0.92,
            roughness: 0.28,
            surfaceFinish: 'knurled',
          },
        },
        {
          name: 'lens_barrel',
          kind: 'cylinder',
          position: [0.16, 0.48, 0.32],
          rotationDeg: [90, 0, 0],
          radiusTop: 0.28,
          radiusBottom: 0.3,
          height: 0.34,
          material: {
            name: 'Brushed Lens Barrel',
            baseColorHex: '#dfe3e8',
            metallic: 0.92,
            roughness: 0.2,
            surfaceFinish: 'brushed_metal',
          },
        },
        {
          name: 'lens_front_glass',
          kind: 'cylinder',
          position: [0.16, 0.48, 0.49],
          rotationDeg: [90, 0, 0],
          radiusTop: 0.22,
          radiusBottom: 0.22,
          height: 0.04,
          material: {
            name: 'Optical Lens Glass',
            baseColorHex: '#1a2338',
            metallic: 0.15,
            roughness: 0.05,
            clearcoat: 1.0,
            surfaceFinish: 'lens_glass',
          },
        },
      ],
    });

    const built = await buildGlbFromParametricBlueprint(bp, { preset: 'high' });
    assert.equal(built.glbBuffer.readUInt32LE(0), 0x46546c67);
    assert.ok(built.glbBuffer.byteLength < TARGET_MAX_BYTES, 'GLB must stay under 5 MB');
    assert.ok(built.glbBuffer.byteLength > 80_000, 'Expected embedded PBR PNG textures to be present');

    // Parse GLB JSON chunk to confirm embedded textures + normal/metallicRoughness bindings + lifted silver brightness
    const jsonChunkLen = built.glbBuffer.readUInt32LE(12);
    const gltfJson = JSON.parse(built.glbBuffer.subarray(20, 20 + jsonChunkLen).toString('utf8'));
    assert.ok(Array.isArray(gltfJson.textures) && gltfJson.textures.length >= 6, 'Expected embedded PBR textures');

    const topPlateMat = gltfJson.materials.find((m: { name: string }) => m.name === 'Brushed Silver Chrome');
    assert.ok(topPlateMat, 'Expected Brushed Silver Chrome material');
    assert.ok(topPlateMat.normalTexture, 'Expected brushed_metal normalTexture');
    assert.ok(topPlateMat.pbrMetallicRoughness?.metallicRoughnessTexture, 'Expected metallicRoughnessTexture');
    assert.ok(
      topPlateMat.pbrMetallicRoughness.baseColorFactor[0] > 0.5,
      `Expected dim silver chrome to be lifted brighter, got ${topPlateMat.pbrMetallicRoughness.baseColorFactor[0]}`,
    );

    const lensMat = gltfJson.materials.find((m: { name: string }) => m.name === 'Optical Lens Glass');
    assert.ok(lensMat?.pbrMetallicRoughness?.baseColorTexture, 'Expected multi-coated lens albedo texture');
    assert.ok(lensMat?.extensions?.KHR_materials_clearcoat, 'Expected clearcoat on optical lens glass');
    assert.ok(
      gltfJson.nodes.some((n: { name: string }) => n.name === 'lens_inner_baffle'),
      'Expected automatic dark matte inner baffle behind optical lens glass',
    );
    assert.ok(built.stats.triangles > 4500, 'Expected fluted 3D knurled dials + hollow lens barrel + 64-seg optical dome to raise mesh detail');
  });

  it('builds Photo Relief GLBs with sharp front PBR texture and clean non-mirrored solid BackShellMaterial', async () => {
    const camPath = path.resolve(
      process.cwd(),
      'src/assets/images/sample_vintage_camera_1797682521175.jpg',
    );
    const cutout = await removeBackgroundLocal(fs.readFileSync(camPath));
    const built = await buildGlbFromCutout(cutout.bgRemovedPng);

    assert.equal(built.glbBuffer.readUInt32LE(0), 0x46546c67);
    assert.ok(built.glbBuffer.byteLength < TARGET_MAX_BYTES, 'Photo Relief GLB must stay under 5 MB');
    assert.ok(built.stats.triangles > 8000, 'Expected high-resolution smooth mesh');

    const jsonChunkLen = built.glbBuffer.readUInt32LE(12);
    const gltfJson = JSON.parse(built.glbBuffer.subarray(20, 20 + jsonChunkLen).toString('utf8'));
    assert.equal(gltfJson.textures.length, 3, 'Expected albedo + normal + metallicRoughness textures');
    assert.equal(gltfJson.meshes[0].primitives.length, 2, 'Expected front textured primitive + non-mirrored solid back primitive');
    const mat = gltfJson.materials[0];
    assert.ok(mat.pbrMetallicRoughness?.baseColorTexture, 'Expected crisp photo albedo texture');
    assert.ok(mat.pbrMetallicRoughness?.metallicRoughnessTexture, 'Expected smart metallicRoughness texture');
    assert.ok(mat.normalTexture, 'Expected photo-derived tangent-space normalMap');
    assert.ok(mat.extensions?.KHR_materials_clearcoat, 'Expected clearcoat extension for glossy reflections');
    const backMat = gltfJson.materials[1];
    assert.equal(backMat?.name, 'BackShellMaterial', 'Expected solid non-mirrored BackShellMaterial');
    assert.equal(backMat?.pbrMetallicRoughness?.baseColorTexture, undefined, 'Back shell must not mirror front photo texture');
    assert.equal(gltfJson.meshes[0].primitives[1].attributes.TEXCOORD_0, undefined, 'Back primitive must omit mirrored TEXCOORD_0');
  });

  it('projects crisp photo details via viewpoint-locked Z-buffer onto front-facing true 3D CAD triangles', async () => {
    const camPath = path.resolve(
      process.cwd(),
      'src/assets/images/sample_vintage_camera_1797682521175.jpg',
    );
    const cutout = await removeBackgroundLocal(fs.readFileSync(camPath));
    const bp = normalizeParametricBlueprint({
      name: 'Rangefinder Camera',
      category: 'camera',
      symmetry: 'none',
      photoCamera: { yawDeg: 10, pitchDeg: 8 },
      parts: [
        {
          name: 'body_leather',
          kind: 'rounded_box',
          position: [0, 0.44, 0],
          width: 1.5,
          height: 0.72,
          depth: 0.38,
          bevelRadius: 0.04,
          material: { name: 'Black Leather', baseColorHex: '#181a1d', metallic: 0.02, roughness: 0.64, surfaceFinish: 'leather' },
        },
        {
          name: 'top_plate_chrome',
          kind: 'rounded_box',
          position: [0, 0.88, 0],
          width: 1.5,
          height: 0.24,
          depth: 0.38,
          bevelRadius: 0.03,
          material: { name: 'Brushed Silver', baseColorHex: '#dfe4ea', metallic: 0.92, roughness: 0.22, surfaceFinish: 'brushed_metal' },
        },
        {
          name: 'lens_main_barrel',
          kind: 'cylinder',
          position: [0.18, 0.46, 0.35],
          rotationDeg: [90, 0, 0],
          radiusTop: 0.3,
          radiusBottom: 0.32,
          height: 0.42,
          openEnded: true,
          material: { name: 'Chrome Barrel', baseColorHex: '#dfe4ea', metallic: 0.92, roughness: 0.2, surfaceFinish: 'brushed_metal' },
        },
        {
          name: 'lens_front_glass',
          kind: 'cylinder',
          position: [0.18, 0.46, 0.54],
          rotationDeg: [90, 0, 0],
          radiusTop: 0.23,
          radiusBottom: 0.23,
          height: 0.04,
          material: { name: 'Optical Glass', baseColorHex: '#1a2338', metallic: 0.14, roughness: 0.05, clearcoat: 1, surfaceFinish: 'lens_glass' },
        },
      ],
    });

    const built = await buildGlbFromParametricBlueprint(bp, {
      preset: 'standard',
      bgRemovedPng: cutout.bgRemovedPng,
    });
    assert.equal(built.glbBuffer.readUInt32LE(0), 0x46546c67);
    assert.ok(built.glbBuffer.byteLength < TARGET_MAX_BYTES, 'Photo-projected CAD GLB must stay under 5 MB');
    assert.equal(built.photoProjection?.applied, true, 'Expected viewpoint-locked photo projection to apply');
    assert.ok((built.photoProjection?.silhouetteIoU ?? 0) >= 0.72, `Expected IoU >= 0.72, got ${built.photoProjection?.silhouetteIoU}`);

    const jsonChunkLen = built.glbBuffer.readUInt32LE(12);
    const gltfJson = JSON.parse(built.glbBuffer.subarray(20, 20 + jsonChunkLen).toString('utf8'));
    assert.ok(
      gltfJson.materials.some((m: { name: string }) => m.name.startsWith('Photo_')),
      'Expected embedded Photo_* projected material',
    );
  });
});
