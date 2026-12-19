import type { MaterialEdit } from './materialPrompt.ts';
import type { AnimationSettings } from './versionHistory.ts';

export interface EmbedGeneratorInput {
  modelUrl: string;
  title?: string;
  animation: AnimationSettings;
  materialEdit?: MaterialEdit | null;
  backgroundHex?: string;
}

/**
 * Safely escapes arbitrary strings for inclusion inside HTML attributes.
 */
function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Validates that a model URL uses a safe relative or http(s) scheme.
 */
export function sanitizeModelUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '/model.glb';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return '/model.glb';
}

function easingExpression(easing: AnimationSettings['easing']): string {
  switch (easing) {
    case 'linear':
      return '(t: number) => t';
    case 'spring':
      return '(t: number) => 1 - Math.exp(-5 * t) * Math.cos(t * Math.PI * 3)';
    case 'bounce':
      return '(t: number) => { const n = 7.5625; const d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; return n * (t -= 2.25 / d) * t + 0.9375; }';
    case 'easeInOut':
    default:
      return '(t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)';
  }
}

/**
 * Generates a self-contained, zero-modification React Three Fiber component for
 * Next.js App Router (`'use client'`). Verified to compile via esbuild in tests.
 */
export function generateReactThreeFiberSnippet(input: EmbedGeneratorInput): string {
  const safeUrl = JSON.stringify(sanitizeModelUrl(input.modelUrl));
  const safeBg = JSON.stringify(/^#[0-9a-fA-F]{6}$/.test(input.backgroundHex ?? '') ? input.backgroundHex : '#ECEEF1');
  const safePreset = JSON.stringify(input.animation.preset);
  const speed = Number(Math.max(0.2, Math.min(3, input.animation.speed)).toFixed(2));
  const intensity = Number(Math.max(0.2, Math.min(2, input.animation.intensity)).toFixed(2));
  const easingFn = easingExpression(input.animation.easing);
  const matJson = input.materialEdit
    ? JSON.stringify({
        colorHex: input.materialEdit.colorHex,
        roughness: input.materialEdit.roughness,
        metalness: input.materialEdit.metalness,
        opacity: input.materialEdit.opacity,
      })
    : 'null';

  return `'use client';

import { Suspense, useEffect, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls, useGLTF } from '@react-three/drei';
import * as THREE from 'three';

const MODEL_URL = ${safeUrl};
const ANIMATION_PRESET: string = ${safePreset};
const SPEED = ${speed};
const INTENSITY = ${intensity};
const MATERIAL_OVERRIDE: { colorHex: string; roughness: number; metalness: number; opacity: number } | null = ${matJson};
const easeValue = ${easingFn};

function EmbeddedModel() {
  const groupRef = useRef<THREE.Group | null>(null);
  const { scene } = useGLTF(MODEL_URL);

  useEffect(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 1.65 / maxDim;
    scene.scale.setScalar(scale);
    scene.position.set(-center.x * scale, -box.min.y * scale + 0.04, -center.z * scale);

    scene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (MATERIAL_OVERRIDE && mesh.material && 'color' in mesh.material) {
        const std = mesh.material as THREE.MeshStandardMaterial;
        std.color.set(MATERIAL_OVERRIDE.colorHex);
        std.roughness = MATERIAL_OVERRIDE.roughness;
        std.metalness = MATERIAL_OVERRIDE.metalness;
        std.transparent = MATERIAL_OVERRIDE.opacity < 1;
        std.opacity = MATERIAL_OVERRIDE.opacity;
        std.needsUpdate = true;
      }
    });
  }, [scene]);

  useFrame((state, rawDelta) => {
    const group = groupRef.current;
    if (!group) return;
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.getElapsedTime() * SPEED;
    const wave = easeValue((Math.sin(t) + 1) * 0.5) * 2 - 1;

    if (ANIMATION_PRESET === 'rotate') {
      group.rotation.y += dt * 0.65 * SPEED * INTENSITY;
    } else if (ANIMATION_PRESET === 'float') {
      group.position.y = Math.sin(t * 1.4) * 0.14 * INTENSITY;
      group.rotation.z = wave * 0.04 * INTENSITY;
    } else if (ANIMATION_PRESET === 'mouse_reactive') {
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, state.pointer.x * 0.65 * INTENSITY, 6, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, -state.pointer.y * 0.35 * INTENSITY, 6, dt);
    } else if (ANIMATION_PRESET === 'scroll_driven') {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = easeValue(Math.min(1, Math.max(0, window.scrollY / maxScroll)));
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, ratio * Math.PI * 2 * INTENSITY, 6, dt);
    } else if (ANIMATION_PRESET === 'exploded') {
      const expand = (0.5 + 0.5 * wave) * 0.25 * INTENSITY;
      let i = 0;
      scene.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.position.y = expand * (i % 2 === 0 ? 1 : -0.4);
          i += 1;
        }
      });
    }
  });

  return (
    <group ref={groupRef}>
      <primitive object={scene} />
    </group>
  );
}

export default function Forma3DEmbed() {
  return (
    <div style={{ width: '100%', height: '520px', borderRadius: '12px', overflow: 'hidden', background: ${safeBg} }}>
      <Canvas shadows dpr={[1, 2]} camera={{ position: [2.35, 1.85, 2.85], fov: 38 }}>
        <color attach="background" args={[${safeBg}]} />
        <Environment resolution={256} frames={1} environmentIntensity={0.75}>
          <Lightformer form="rect" intensity={2} position={[0, 6, 3]} scale={[8, 4, 1]} />
          <Lightformer form="rect" intensity={1.4} position={[-5, 3, -3]} scale={[5, 4, 1]} />
        </Environment>
        <hemisphereLight args={['#F0F5FF', '#D3D7DF', 1]} />
        <directionalLight position={[4.5, 6.2, 4.5]} intensity={2.1} castShadow />
        <ContactShadows position={[0, 0.005, 0]} opacity={0.35} scale={5} blur={2.2} far={3.5} />
        <Suspense fallback={null}>
          <EmbeddedModel />
        </Suspense>
        <OrbitControls enableDamping maxPolarAngle={Math.PI * 0.495} />
      </Canvas>
    </div>
  );
}
`;
}

/**
 * Generates a ready-to-paste HTML `<model-viewer>` snippet with safe attribute escaping.
 */
export function generateModelViewerSnippet(input: EmbedGeneratorInput): string {
  const safeUrl = escapeHtmlAttr(sanitizeModelUrl(input.modelUrl));
  const safeTitle = escapeHtmlAttr(input.title || 'Forma3D Model');
  const safeBg = escapeHtmlAttr(
    /^#[0-9a-fA-F]{6}$/.test(input.backgroundHex ?? '') ? input.backgroundHex! : '#ECEEF1',
  );
  const autoRotate =
    input.animation.preset === 'rotate' || input.animation.preset === 'float'
      ? `\n  auto-rotate\n  rotation-per-second="${Math.round(input.animation.speed * 28)}deg"`
      : '';

  return `<script type="module" src="https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js"></script>

<model-viewer
  src="${safeUrl}"
  alt="${safeTitle}"
  camera-controls${autoRotate}
  shadow-intensity="0.85"
  exposure="1.05"
  style="width: 100%; height: 520px; border-radius: 12px; background-color: ${safeBg};"
></model-viewer>`;
}
