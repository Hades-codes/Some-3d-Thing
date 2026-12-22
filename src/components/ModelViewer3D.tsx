import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  Grid3x3,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { CandidateExports, LightingPreset, ModelStats } from '../shared/types.ts';
import type { MaterialEdit } from '../shared/materialPrompt.ts';
import type { AnimationSettings, EasingMode } from '../shared/versionHistory.ts';
import { formatBytes } from '../lib/api.ts';

interface PresetConfig {
  id: LightingPreset;
  label: string;
  bg: string;
  isDark: boolean;
  keyColor: string;
  keyIntensity: number;
  keyPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  rimPos: [number, number, number];
  envIntensity: number;
  gridColor: string;
  gridCenterColor: string;
  shadowOpacity: number;
}

const LIGHTING_PRESETS: Record<LightingPreset, PresetConfig> = {
  studio: {
    id: 'studio',
    label: 'Studio',
    bg: '#ECEEF1',
    isDark: false,
    keyColor: '#FFF7EB',
    keyIntensity: 2.1,
    keyPos: [4.5, 6.2, 4.5],
    hemiSky: '#F0F5FF',
    hemiGround: '#D3D7DF',
    hemiIntensity: 1.05,
    rimColor: '#DBEAFE',
    rimIntensity: 0.9,
    rimPos: [-4.2, 3.8, -4.5],
    envIntensity: 1.05,
    gridColor: '#D6DBE3',
    gridCenterColor: '#BAC2CE',
    shadowOpacity: 0.36,
  },
  showroom: {
    id: 'showroom',
    label: 'Showroom',
    bg: '#D9E0E8',
    isDark: false,
    keyColor: '#FFFFFF',
    keyIntensity: 2.5,
    keyPos: [3.2, 7.5, 3.2],
    hemiSky: '#E6F0FA',
    hemiGround: '#B6C0CC',
    hemiIntensity: 1.0,
    rimColor: '#C7D9F2',
    rimIntensity: 1.35,
    rimPos: [-5, 3.4, -3.5],
    envIntensity: 1.25,
    gridColor: '#C2CBD6',
    gridCenterColor: '#9DAAB9',
    shadowOpacity: 0.42,
  },
  clay: {
    id: 'clay',
    label: 'Warm Clay',
    bg: '#EDE6DD',
    isDark: false,
    keyColor: '#FFE8C8',
    keyIntensity: 2.35,
    keyPos: [5.5, 4.8, 3.6],
    hemiSky: '#FFF5E6',
    hemiGround: '#CBBBAE',
    hemiIntensity: 0.9,
    rimColor: '#E4EEF7',
    rimIntensity: 0.85,
    rimPos: [-4, 3.5, -4],
    envIntensity: 0.88,
    gridColor: '#D7CCC0',
    gridCenterColor: '#BBAE9E',
    shadowOpacity: 0.38,
  },
  nocturne: {
    id: 'nocturne',
    label: 'Nocturne',
    bg: '#131720',
    isDark: true,
    keyColor: '#FFEBD2',
    keyIntensity: 2.2,
    keyPos: [4.2, 5.5, 4.2],
    hemiSky: '#6380A6',
    hemiGround: '#1D2230',
    hemiIntensity: 0.55,
    rimColor: '#7CB2FF',
    rimIntensity: 1.9,
    rimPos: [-4.5, 3.5, -4.5],
    envIntensity: 0.95,
    gridColor: '#252C3B',
    gridCenterColor: '#374259',
    shadowOpacity: 0.62,
  },
};

type CameraAngleId = 'three_quarter' | 'front' | 'side' | 'back' | 'top';

const CAMERA_ANGLES: Array<{ id: CameraAngleId; label: string; pos: [number, number, number] }> = [
  { id: 'front', label: 'Front', pos: [0, 1.05, 3.6] },
  { id: 'three_quarter', label: '3/4', pos: [2.35, 1.85, 2.85] },
  { id: 'side', label: 'Side', pos: [3.6, 1.05, 0] },
  { id: 'back', label: 'Back', pos: [0, 1.1, -3.6] },
  { id: 'top', label: 'Top', pos: [0.01, 4.1, 0.9] },
];

const DEFAULT_CAMERA_POS = new THREE.Vector3(2.35, 1.85, 2.85);
const DEFAULT_TARGET = new THREE.Vector3(0, 0.82, 0);

function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function applyEasing(t: number, mode: EasingMode): number {
  const x = Math.max(0, Math.min(1, t));
  if (mode === 'linear') return x;
  if (mode === 'spring') return 1 - Math.exp(-5 * x) * Math.cos(x * Math.PI * 3);
  if (mode === 'bounce') {
    const n1 = 7.5625;
    const d1 = 2.75;
    let v = x;
    if (v < 1 / d1) return n1 * v * v;
    if (v < 2 / d1) return n1 * (v -= 1.5 / d1) * v + 0.75;
    if (v < 2.5 / d1) return n1 * (v -= 2.25 / d1) * v + 0.9375;
    return n1 * (v -= 2.625 / d1) * v + 0.984375;
  }
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

interface OriginalMaterialSnapshot {
  color: THREE.Color;
  map: THREE.Texture | null;
  roughness: number;
  metalness: number;
  opacity: number;
  transparent: boolean;
  emissive: THREE.Color;
  emissiveIntensity: number;
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of materials) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.emissiveMap?.dispose();
        mat.dispose();
      }
    }
  });
}

interface AnimatedSubjectProps {
  animation: AnimationSettings;
  isSoftwareGl: boolean;
  children: ReactNode;
}

function AnimatedSubject({ animation, isSoftwareGl, children }: AnimatedSubjectProps) {
  const groupRef = useRef<THREE.Group | null>(null);
  const basePositionsRef = useRef<WeakMap<THREE.Object3D, THREE.Vector3>>(new WeakMap());

  useFrame((state, rawDelta) => {
    const group = groupRef.current;
    if (!group) return;
    const dt = Math.min(rawDelta, 0.05);
    const { preset, speed, intensity, easing, scrollProgress } = animation;
    const t = state.clock.getElapsedTime() * speed;
    const cycle = (Math.sin(t * 1.4) + 1) * 0.5;
    const eased = applyEasing(cycle, easing);

    if (preset === 'none') {
      group.position.y = THREE.MathUtils.damp(group.position.y, 0, 8, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, 0, 8, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 8, dt);
    } else if (preset === 'rotate') {
      group.position.y = THREE.MathUtils.damp(group.position.y, 0, 8, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, 0, 8, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 8, dt);
      if (!isSoftwareGl) {
        group.rotation.y += dt * 0.65 * speed * intensity;
      }
    } else if (preset === 'float') {
      group.position.y = (eased - 0.5) * 0.24 * intensity;
      group.rotation.z = (eased - 0.5) * 0.08 * intensity;
      group.rotation.x = Math.cos(t * 0.9) * 0.04 * intensity;
    } else if (preset === 'mouse_reactive') {
      group.position.y = THREE.MathUtils.damp(group.position.y, 0, 8, dt);
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, state.pointer.x * 0.72 * intensity, 6, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, -state.pointer.y * 0.36 * intensity, 6, dt);
    } else if (preset === 'scroll_driven') {
      const ratio = applyEasing(scrollProgress ?? 0.35, easing);
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, ratio * Math.PI * 2 * intensity, 7, dt);
      group.position.y = THREE.MathUtils.damp(group.position.y, Math.sin(ratio * Math.PI) * 0.16 * intensity, 7, dt);
    }

    // Exploded view smoothly separates child meshes / layers outward
    const expand = preset === 'exploded' ? 0.22 * intensity * (0.45 + 0.55 * eased) : 0;
    let meshIndex = 0;
    group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!basePositionsRef.current.has(mesh)) {
        basePositionsRef.current.set(mesh, mesh.position.clone());
      }
      const base = basePositionsRef.current.get(mesh)!;
      const spreadY = preset === 'exploded' ? ((meshIndex % 3) - 1) * expand * 0.95 + expand * 0.35 : 0;
      const spreadX = preset === 'exploded' ? (meshIndex % 2 === 0 ? -1 : 1) * expand * 0.45 : 0;
      mesh.position.x = THREE.MathUtils.damp(mesh.position.x, base.x + spreadX, 7, dt);
      mesh.position.y = THREE.MathUtils.damp(mesh.position.y, base.y + spreadY, 7, dt);
      meshIndex += 1;
    });
  });

  return <group ref={groupRef}>{children}</group>;
}

interface LoadedGlbProps {
  url: string;
  wireframe: boolean;
  materialEdit: MaterialEdit | null;
  exploded: boolean;
  onLoaded?: (info: { vertices: number; triangles: number }) => void;
  onError?: (message: string) => void;
}

interface DetectedEmissiveLight {
  position: [number, number, number];
  color: string;
  intensity: number;
}

function LoadedGlbModel({
  url,
  wireframe,
  materialEdit,
  exploded,
  onLoaded,
  onError,
}: LoadedGlbProps) {
  const [group, setGroup] = useState<THREE.Group | null>(null);
  const [emissiveLights, setEmissiveLights] = useState<DetectedEmissiveLight[]>([]);
  const previousRef = useRef<THREE.Group | null>(null);
  const originalMatsRef = useRef<WeakMap<THREE.Material, OriginalMaterialSnapshot>>(new WeakMap());

  useEffect(() => {
    let cancelled = false;
    const loader = new GLTFLoader();

    loader.load(
      url,
      (gltf) => {
        if (cancelled) {
          disposeObject3D(gltf.scene);
          return;
        }
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetScale = 1.65 / maxDim;

        root.scale.setScalar(targetScale);
        root.position.set(
          -center.x * targetScale,
          -box.min.y * targetScale + 0.015,
          -center.z * targetScale,
        );
        root.updateMatrixWorld(true);

        let vertices = 0;
        let triangles = 0;
        const lightsFound: DetectedEmissiveLight[] = [];

        root.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const geo = mesh.geometry;
          if (geo) {
            const posAttr = geo.getAttribute('position');
            if (posAttr) vertices += posAttr.count;
            if (geo.index) triangles += geo.index.count / 3;
            else if (posAttr) triangles += posAttr.count / 3;
          }
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            if (!m) return;
            const std = m as THREE.MeshStandardMaterial;
            if (!originalMatsRef.current.has(m) && 'color' in std) {
              originalMatsRef.current.set(m, {
                color: std.color.clone(),
                map: std.map ?? null,
                roughness: std.roughness ?? 0.58,
                metalness: std.metalness ?? 0.08,
                opacity: std.opacity ?? 1,
                transparent: Boolean(std.transparent),
                emissive: std.emissive ? std.emissive.clone() : new THREE.Color('#000000'),
                emissiveIntensity: std.emissiveIntensity ?? 0,
              });
            }
            if ('envMapIntensity' in std) {
              const phys = std as THREE.MeshPhysicalMaterial;
              const cc = phys.clearcoat ?? 0;
              const mName = (std.name ?? '').toLowerCase();
              const isOptic = cc >= 0.85 || /lens|glass|optic|viewfinder|window|screen|crystal/.test(mName);
              if (isOptic && 'ior' in phys) {
                phys.ior = 1.54;
                phys.reflectivity = 1.0;
                phys.clearcoatRoughness = Math.min(phys.clearcoatRoughness ?? 0.04, 0.04);
                phys.envMapIntensity = 2.15;
              } else if (std.metalnessMap) {
                // Packed glTF metallicRoughness maps modulate reflectivity per texel accurately:
                // chrome (B~0.94) gleams bright, while pebbled leather (B~0.04) stays richly matte.
                std.envMapIntensity = 1.75;
              } else {
                const metal = std.metalness ?? 0;
                std.envMapIntensity =
                  metal >= 0.65 ? 1.92 : cc >= 0.45 || std.roughness <= 0.2 ? 1.52 : 1.15;
              }
            }
            if ('wireframe' in std) std.wireframe = wireframe;
            m.needsUpdate = true;

            // Auto-mount a subtle warm practical light at glowing bulb / emissive elements
            if (
              lightsFound.length < 2 &&
              std.emissive &&
              (std.emissiveIntensity ?? 0) >= 0.8 &&
              (std.emissive.r + std.emissive.g + std.emissive.b) > 0.35
            ) {
              const meshBox = new THREE.Box3().setFromObject(mesh);
              const meshCenter = meshBox.getCenter(new THREE.Vector3());
              lightsFound.push({
                position: [meshCenter.x, meshCenter.y, meshCenter.z],
                color: `#${std.emissive.getHexString()}`,
                intensity: Math.min(2.2, (std.emissiveIntensity ?? 1) * 0.7),
              });
            }
          });
        });

        if (previousRef.current) disposeObject3D(previousRef.current);
        previousRef.current = root;
        setGroup(root);
        setEmissiveLights(lightsFound);
        onLoaded?.({ vertices: Math.round(vertices), triangles: Math.round(triangles) });
      },
      undefined,
      () => {
        if (!cancelled) onError?.('Unable to render the GLB mesh inside the 3D viewport.');
      },
    );

    return () => {
      cancelled = true;
    };
  }, [url]);

  // Apply wireframe & non-destructive PBR material override cleanly
  useEffect(() => {
    if (!group) return;
    group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (!m) return;
        const std = m as THREE.MeshStandardMaterial;
        const orig = originalMatsRef.current.get(m);
        if (orig) {
          if (materialEdit) {
            std.color.set(materialEdit.colorHex);
            std.roughness = materialEdit.roughness;
            std.metalness = materialEdit.metalness;
            std.opacity = materialEdit.opacity;
            std.transparent = materialEdit.opacity < 1;
            // Tint over existing texture or clear map for strong finish swaps
            std.map = materialEdit.metalness > 0.7 ? null : orig.map;
          } else {
            std.color.copy(orig.color);
            std.map = orig.map;
            std.roughness = orig.roughness;
            std.metalness = orig.metalness;
            std.opacity = orig.opacity;
            std.transparent = orig.transparent;
            if (std.emissive) std.emissive.copy(orig.emissive);
            std.emissiveIntensity = orig.emissiveIntensity;
          }
        }
        if ('wireframe' in std) std.wireframe = wireframe;
        std.needsUpdate = true;
      });
    });
  }, [group, wireframe, materialEdit, exploded]);

  useEffect(() => {
    return () => {
      if (previousRef.current) {
        disposeObject3D(previousRef.current);
        previousRef.current = null;
      }
    };
  }, []);

  if (!group) return null;
  return (
    <group>
      <primitive object={group} />
      {emissiveLights.map((lt, idx) => (
        <pointLight
          key={idx}
          position={lt.position}
          color={lt.color}
          intensity={lt.intensity}
          distance={3.2}
          decay={2}
        />
      ))}
    </group>
  );
}

function StudioEmptyPedestal({
  wireframe,
  isDark,
  materialEdit,
}: {
  wireframe: boolean;
  isDark: boolean;
  materialEdit: MaterialEdit | null;
}) {
  const accent = materialEdit?.colorHex ?? (isDark ? '#5A6B89' : '#9AA4B2');
  const bodyColor = isDark ? '#212735' : '#DFE3EA';
  const capColor = isDark ? '#2D3648' : '#ECEFF4';

  return (
    <group position={[0, 0, 0]}>
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <cylinderGeometry args={[1.08, 1.14, 0.08, 64]} />
        <meshStandardMaterial color={bodyColor} roughness={0.55} metalness={0.18} wireframe={wireframe} />
      </mesh>
      <mesh position={[0, 0.085, 0]} receiveShadow>
        <cylinderGeometry args={[0.96, 1.0, 0.02, 64]} />
        <meshStandardMaterial color={capColor} roughness={0.4} metalness={0.1} wireframe={wireframe} />
      </mesh>
      <group position={[0, 0.1, 0]}>
        <mesh position={[0, 0.44, 0]} castShadow>
          <octahedronGeometry args={[0.42, 1]} />
          <meshStandardMaterial
            color={accent}
            roughness={materialEdit?.roughness ?? 0.35}
            metalness={materialEdit?.metalness ?? 0.45}
            wireframe={!materialEdit || wireframe}
            transparent
            opacity={materialEdit ? materialEdit.opacity : isDark ? 0.55 : 0.45}
          />
        </mesh>
        <mesh position={[0, 0.18, 0]} castShadow>
          <torusGeometry args={[0.28, 0.05, 20, 48]} />
          <meshStandardMaterial
            color={accent}
            roughness={0.4}
            metalness={0.5}
            wireframe={wireframe}
            transparent
            opacity={0.5}
          />
        </mesh>
      </group>
    </group>
  );
}

interface SnapshotBridgeProps {
  captureRef: React.MutableRefObject<(() => string | null) | null>;
}

function SnapshotBridge({ captureRef }: SnapshotBridgeProps) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    captureRef.current = () => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    };
    return () => {
      captureRef.current = null;
    };
  }, [gl, scene, camera, captureRef]);
  return null;
}

interface CameraRigProps {
  autoRotate: boolean;
  resetSignal: number;
  targetPose: { pos: [number, number, number]; nonce: number };
  isSoftwareGl: boolean;
}

function CameraRig({ autoRotate, resetSignal, targetPose, isSoftwareGl }: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();
  const desiredPosRef = useRef<THREE.Vector3 | null>(null);
  const prevSignalRef = useRef(resetSignal);
  const prevNonceRef = useRef(targetPose.nonce);

  useEffect(() => {
    if (resetSignal !== prevSignalRef.current) {
      prevSignalRef.current = resetSignal;
      desiredPosRef.current = DEFAULT_CAMERA_POS.clone();
    }
  }, [resetSignal]);

  useEffect(() => {
    if (targetPose.nonce !== prevNonceRef.current) {
      prevNonceRef.current = targetPose.nonce;
      desiredPosRef.current = new THREE.Vector3(...targetPose.pos);
    }
  }, [targetPose]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const goal = desiredPosRef.current;
    if (!goal || !controlsRef.current) return;
    if (isSoftwareGl) {
      camera.position.copy(goal);
      controlsRef.current.target.copy(DEFAULT_TARGET);
      controlsRef.current.update();
      desiredPosRef.current = null;
      return;
    }
    camera.position.x = THREE.MathUtils.damp(camera.position.x, goal.x, 7.5, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, goal.y, 7.5, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, goal.z, 7.5, dt);
    const t = controlsRef.current.target;
    t.x = THREE.MathUtils.damp(t.x, DEFAULT_TARGET.x, 7.5, dt);
    t.y = THREE.MathUtils.damp(t.y, DEFAULT_TARGET.y, 7.5, dt);
    t.z = THREE.MathUtils.damp(t.z, DEFAULT_TARGET.z, 7.5, dt);
    controlsRef.current.update();
    if (camera.position.distanceTo(goal) < 0.015 && t.distanceTo(DEFAULT_TARGET) < 0.015) {
      camera.position.copy(goal);
      t.copy(DEFAULT_TARGET);
      controlsRef.current.update();
      desiredPosRef.current = null;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      target={[DEFAULT_TARGET.x, DEFAULT_TARGET.y, DEFAULT_TARGET.z]}
      enableDamping={!isSoftwareGl}
      dampingFactor={0.07}
      autoRotate={autoRotate && !isSoftwareGl}
      autoRotateSpeed={1.6}
      minDistance={1.15}
      maxDistance={7.5}
      maxPolarAngle={Math.PI * 0.495}
      onStart={() => {
        desiredPosRef.current = null;
      }}
    />
  );
}

class ViewerErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

interface ModelViewer3DProps {
  modelUrl: string | null;
  downloadUrl: string | null;
  exportsMap?: CandidateExports | null;
  fileName: string | null;
  modelUsed: string | null;
  stats: ModelStats | null;
  storageMode: 'local' | 'supabase';
  isProcessing: boolean;
  progress: number;
  stageLabel: string;
  materialEdit?: MaterialEdit | null;
  animation: AnimationSettings;
  sourcePreviewUrl?: string | null;
  onOpenEmbed?: () => void;
  captureSnapshotRef?: React.MutableRefObject<(() => string | null) | null>;
}

export function ModelViewer3D({
  modelUrl,
  downloadUrl,
  exportsMap,
  fileName,
  modelUsed,
  stats,
  storageMode,
  isProcessing,
  progress,
  stageLabel,
  materialEdit = null,
  animation,
  sourcePreviewUrl = null,
  onOpenEmbed,
  captureSnapshotRef,
}: ModelViewer3DProps) {
  const [preset, setPreset] = useState<LightingPreset>('studio');
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [comparePhoto, setComparePhoto] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);
  const [cameraAngle, setCameraAngle] = useState<CameraAngleId>('three_quarter');
  const [cameraPose, setCameraPose] = useState<{ pos: [number, number, number]; nonce: number }>({
    pos: [DEFAULT_CAMERA_POS.x, DEFAULT_CAMERA_POS.y, DEFAULT_CAMERA_POS.z],
    nonce: 0,
  });
  const [contextLost, setContextLost] = useState(false);
  const [meshError, setMeshError] = useState<string | null>(null);
  const [runtimeStats, setRuntimeStats] = useState<{ vertices: number; triangles: number } | null>(
    null,
  );
  const internalCaptureRef = useRef<(() => string | null) | null>(null);
  const snapshotRef = captureSnapshotRef ?? internalCaptureRef;

  const isSoftwareGl = useMemo(() => detectSoftwareGl(), []);
  const activePreset = LIGHTING_PRESETS[preset];

  useEffect(() => {
    setMeshError(null);
    setRuntimeStats(null);
  }, [modelUrl]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key.toLowerCase() === 'h') setDockOpen((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const displayVertices = runtimeStats?.vertices || stats?.vertices || 0;
  const displayTriangles = runtimeStats?.triangles || stats?.triangles || 0;
  const dockBg = activePreset.isDark
    ? 'bg-[#171C26]/95 border-white/12 text-[#F2F4F7]'
    : 'bg-[#FFFFFF]/95 border-[#DCE1E8] text-[#111318]';
  const subtleText = activePreset.isDark ? 'text-[#9BA4B5]' : 'text-[#667085]';

  const fallbackUi = (
    <div className="flex h-full w-full flex-col items-center justify-center bg-[#ECEEF1] p-8 text-center">
      <p className="font-display text-base font-semibold text-[#111318]">
        3D viewport unavailable
      </p>
      <p className="mt-1.5 max-w-sm text-sm text-[#667085]">
        WebGL could not initialize in this browser context. You can still download the generated GLB file directly.
      </p>
      {downloadUrl && (
        <a
          href={downloadUrl}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-[#232732]"
        >
          <Download className="h-3.5 w-3.5" />
          Download GLB
        </a>
      )}
    </div>
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#FFFFFF]">
      {/* Viewer Top Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ECEEF2] px-5 py-3.5">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-[#111318] truncate">
            {modelUrl && fileName ? fileName : 'Interactive 3D Stage'}
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#667085] tabular-nums">
            {modelUrl ? (
              <>
                <span>{modelUsed || 'GLB Mesh'}</span>
                {materialEdit && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{materialEdit.label}</span>
                  </>
                )}
                {displayTriangles > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{displayTriangles.toLocaleString()} tris</span>
                  </>
                )}
                {displayVertices > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{displayVertices.toLocaleString()} verts</span>
                  </>
                )}
                {stats?.byteSize ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(stats.byteSize)}</span>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <span>{storageMode === 'supabase' ? 'Supabase' : 'Local disk'}</span>
              </>
            ) : (
              <span>Upload an image on the left to reconstruct and inspect a GLB mesh</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onOpenEmbed && (
            <button
              type="button"
              onClick={onOpenEmbed}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE1E8] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#111318] transition-colors hover:border-[#98A2B3] hover:bg-[#F8F9FB] whitespace-nowrap shrink-0"
            >
              <Code2 className="h-3.5 w-3.5" />
              Embed Code
            </button>
          )}

          {exportsMap && (
            <>
              {(['obj', 'stl', 'usdz'] as const).map((fmt) => (
                <a
                  key={fmt}
                  href={exportsMap[fmt]}
                  download
                  className="rounded-lg border border-[#DCE1E8] bg-[#FFFFFF] px-2.5 py-2 font-mono text-[11px] font-medium uppercase text-[#344054] transition-colors hover:border-[#98A2B3] hover:bg-[#F8F9FB] whitespace-nowrap shrink-0"
                >
                  {fmt}
                </a>
              ))}
            </>
          )}

          {downloadUrl ? (
            <a
              href={downloadUrl}
              download
              className="inline-flex items-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#232732] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download GLB
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-2 rounded-lg bg-[#E4E7EC] px-4 py-2 text-xs font-medium text-[#98A2B3] cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download GLB
            </button>
          )}
        </div>
      </div>

      {/* 3D Canvas Container */}
      <div
        className="relative h-[460px] w-full sm:h-[520px] lg:h-[540px]"
        style={{ backgroundColor: activePreset.bg }}
      >
        {contextLost ? (
          fallbackUi
        ) : (
          <ViewerErrorBoundary fallback={fallbackUi}>
            <Canvas
              shadows={!isSoftwareGl}
              dpr={isSoftwareGl ? 1 : [1, 2]}
              camera={{
                position: [DEFAULT_CAMERA_POS.x, DEFAULT_CAMERA_POS.y, DEFAULT_CAMERA_POS.z],
                fov: 38,
                near: 0.1,
                far: 50,
              }}
              gl={{
                antialias: !isSoftwareGl,
                preserveDrawingBuffer: true,
                powerPreference: 'high-performance',
                toneMapping: THREE.ACESFilmicToneMapping,
                toneMappingExposure: activePreset.isDark ? 1.06 : 1.14,
              }}
              onCreated={({ gl }) => {
                const canvas = gl.domElement;
                const handleLost = (e: Event) => {
                  e.preventDefault();
                  setContextLost(true);
                };
                const handleRestored = () => setContextLost(false);
                canvas.addEventListener('webglcontextlost', handleLost);
                canvas.addEventListener('webglcontextrestored', handleRestored);
              }}
            >
              <color attach="background" args={[activePreset.bg]} />
              <fog attach="fog" args={[activePreset.bg, 7, 18]} />

              <Environment resolution={256} frames={1} environmentIntensity={activePreset.envIntensity}>
                {/* Enclosed 360-degree studio cyclorama dome eliminates black voids that turn chrome/silver charcoal */}
                <mesh scale={24}>
                  <sphereGeometry args={[1, 24, 16]} />
                  <meshBasicMaterial
                    color={activePreset.isDark ? '#2B3548' : '#E6EBF1'}
                    side={THREE.BackSide}
                  />
                </mesh>
                {/* Bright studio ceiling canopy for satin top-plate & lens dome highlights */}
                <Lightformer form="rect" intensity={3.2} color="#FFFFFF" position={[0, 8, 1.5]} rotation={[Math.PI / 2, 0, 0]} scale={[18, 12, 1]} />
                {/* Large front-left softbox wrapping brushed silver & curved glass optics */}
                <Lightformer form="rect" intensity={2.4} color="#FFFFFF" position={[-5.5, 3.6, 6.5]} rotation={[0.18, 0.72, 0]} scale={[10, 7, 1]} />
                {/* Warm key studio panel */}
                <Lightformer form="rect" intensity={2.5} color="#FFF6E8" position={[6.5, 3.2, 3.5]} rotation={[0, -Math.PI / 2.2, 0]} scale={[8, 6.5, 1]} />
                {/* Cool rim strip for crisp silhouette separation */}
                <Lightformer form="rect" intensity={2.2} color="#DCEBFF" position={[-6.5, 3.2, -3.5]} rotation={[0, Math.PI / 2.2, 0]} scale={[8.5, 5.5, 1]} />
                {/* Secondary soft back bounce wall */}
                <Lightformer form="rect" intensity={1.7} color="#F2F6FB" position={[0, 3.8, -8]} rotation={[0, 0, 0]} scale={[14, 7, 1]} />
                {/* Subtle studio floor negative-fill band for crisp chrome horizon contrast */}
                <Lightformer form="ring" intensity={0.95} color={activePreset.isDark ? '#3B485E' : '#CFD7E2'} position={[0, -3.5, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={16} />
                {/* Crisp overhead specular highlight strip for showroom lens & bevel sparkle */}
                <Lightformer form="rect" intensity={4.5} color="#FFFFFF" position={[2.2, 5.5, 5.2]} rotation={[0.55, -0.35, 0]} scale={[3.4, 0.85, 1]} />
                {/* Thin vertical side specular ribbon produces authentic studio reflections on brushed barrels & fluted dials */}
                <Lightformer form="rect" intensity={3.8} color="#F8FBFF" position={[5.8, 1.8, 4.8]} rotation={[0, -0.95, 0]} scale={[0.75, 6.2, 1]} />
                <Lightformer form="rect" intensity={3.0} color="#E6F0FF" position={[-6.0, 2.0, 4.2]} rotation={[0, 0.98, 0]} scale={[0.8, 5.8, 1]} />
              </Environment>

              <hemisphereLight args={[activePreset.hemiSky, activePreset.hemiGround, activePreset.hemiIntensity]} />
              <directionalLight
                position={activePreset.keyPos}
                intensity={activePreset.keyIntensity}
                color={activePreset.keyColor}
                castShadow={!isSoftwareGl}
                shadow-mapSize={[1024, 1024]}
                shadow-camera-left={-3}
                shadow-camera-right={3}
                shadow-camera-top={3}
                shadow-camera-bottom={-3}
                shadow-camera-near={1}
                shadow-camera-far={18}
                shadow-bias={-0.0005}
                shadow-normalBias={0.02}
              />
              {/* Soft front fill reveals pebbled leatherette, dial knurling, and optical lens color */}
              <directionalLight
                position={[-2.2, 2.2, 5.0]}
                intensity={activePreset.isDark ? 0.5 : 0.85}
                color="#F4F7FC"
              />
              <directionalLight
                position={activePreset.rimPos}
                intensity={activePreset.rimIntensity}
                color={activePreset.rimColor}
              />

              <gridHelper args={[10, 20, activePreset.gridCenterColor, activePreset.gridColor]} position={[0, 0, 0]} />

              {!isSoftwareGl && (
                <ContactShadows
                  position={[0, 0.005, 0]}
                  opacity={activePreset.shadowOpacity}
                  scale={5.2}
                  blur={2.2}
                  far={3.5}
                  resolution={256}
                />
              )}

              <Suspense fallback={null}>
                <AnimatedSubject animation={animation} isSoftwareGl={isSoftwareGl}>
                  {modelUrl ? (
                    <LoadedGlbModel
                      url={modelUrl}
                      wireframe={wireframe}
                      materialEdit={materialEdit}
                      exploded={animation.preset === 'exploded'}
                      onLoaded={setRuntimeStats}
                      onError={setMeshError}
                    />
                  ) : (
                    <StudioEmptyPedestal
                      wireframe={wireframe}
                      isDark={activePreset.isDark}
                      materialEdit={materialEdit}
                    />
                  )}
                </AnimatedSubject>
              </Suspense>

              <SnapshotBridge captureRef={snapshotRef} />
              <CameraRig
                autoRotate={autoRotate && animation.preset === 'none'}
                resetSignal={resetSignal}
                targetPose={cameraPose}
                isSoftwareGl={isSoftwareGl}
              />
            </Canvas>
          </ViewerErrorBoundary>
        )}

        {modelUrl && !isProcessing && !meshError && (
          <div
            className={`pointer-events-none absolute left-4 top-3.5 hidden sm:block text-[11px] font-medium ${
              activePreset.isDark ? 'text-[#CBD5E1]/80' : 'text-[#667085]'
            }`}
          >
            Drag to rotate · Scroll to zoom
          </div>
        )}

        {modelUrl && sourcePreviewUrl && !isProcessing && (
          <div className="absolute right-3.5 top-3.5 z-10 flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={() => setComparePhoto((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shadow-xs ${
                comparePhoto
                  ? activePreset.isDark
                    ? 'border-[#3B82F6] bg-[#1E293B] text-white'
                    : 'border-[#111318] bg-[#111318] text-white'
                  : `${dockBg} hover:opacity-95`
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              {comparePhoto ? 'Hide Photo' : 'Compare Photo'}
            </button>

            {comparePhoto && (
              <div
                className={`overflow-hidden rounded-lg border p-1.5 shadow-sm ${dockBg}`}
              >
                <div className="mb-1 flex items-center justify-between gap-3 px-0.5">
                  <span className={`text-[10px] font-medium uppercase tracking-wide ${subtleText}`}>
                    Original Photo
                  </span>
                  <button
                    type="button"
                    aria-label="Close original photo preview"
                    onClick={() => setComparePhoto(false)}
                    className={`${subtleText} hover:opacity-80`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <img
                  src={sourcePreviewUrl}
                  alt="Original reference photo"
                  className="h-32 w-32 rounded object-contain bg-[#F8F9FB] sm:h-40 sm:w-40"
                />
              </div>
            )}
          </div>
        )}

        {isProcessing && (
          <div className="pointer-events-none absolute inset-x-0 top-5 flex justify-center px-4">
            <div className="flex items-center gap-3 rounded-lg border border-[#DCE1E8] bg-[#FFFFFF]/95 px-4 py-2 text-xs text-[#111318] shadow-sm">
              <span className="font-medium">{stageLabel}</span>
              <span className="font-mono text-[#667085] tabular-nums">{progress}%</span>
            </div>
          </div>
        )}

        {meshError && (
          <div className="absolute inset-x-0 top-5 flex justify-center px-4">
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs font-medium text-[#991B1B]">
              {meshError}
            </div>
          </div>
        )}

        {/* Unified Collapsible Bottom Control Dock */}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center px-3">
          <button
            type="button"
            onClick={() => setDockOpen((open) => !open)}
            aria-expanded={dockOpen}
            className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${dockBg}`}
          >
            {dockOpen ? (
              <>
                <ChevronDown className="h-3 w-3" />
                Hide Controls
              </>
            ) : (
              <>
                <ChevronUp className="h-3 w-3" />
                Show Controls
              </>
            )}
          </button>

          {dockOpen && (
            <div
              className={`pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 shadow-sm ${dockBg}`}
            >
              <button
                type="button"
                onClick={() => setAutoRotate((v) => !v)}
                aria-pressed={autoRotate}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  autoRotate
                    ? activePreset.isDark
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#111318] text-white'
                    : activePreset.isDark
                      ? 'text-[#CBD5E1] hover:bg-white/10'
                      : 'text-[#475467] hover:bg-[#F2F4F7]'
                }`}
              >
                {autoRotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                Auto-Rotate
              </button>

              <button
                type="button"
                onClick={() => setWireframe((v) => !v)}
                aria-pressed={wireframe}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  wireframe
                    ? activePreset.isDark
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#111318] text-white'
                    : activePreset.isDark
                      ? 'text-[#CBD5E1] hover:bg-white/10'
                      : 'text-[#475467] hover:bg-[#F2F4F7]'
                }`}
              >
                <Grid3x3 className="h-3.5 w-3.5" />
                Wireframe
              </button>

              <button
                type="button"
                onClick={() => setResetSignal((n) => n + 1)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activePreset.isDark
                    ? 'text-[#CBD5E1] hover:bg-white/10'
                    : 'text-[#475467] hover:bg-[#F2F4F7]'
                }`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>

              <span
                aria-hidden="true"
                className={`mx-1 hidden h-4 w-px sm:inline-block ${
                  activePreset.isDark ? 'bg-white/15' : 'bg-[#E4E7EC]'
                }`}
              />

              <div
                role="group"
                aria-label="Camera angle"
                className={`flex items-center gap-0.5 rounded-lg p-0.5 ${
                  activePreset.isDark ? 'bg-white/8' : 'bg-[#F2F4F7]'
                }`}
              >
                {CAMERA_ANGLES.map((ang) => {
                  const active = cameraAngle === ang.id;
                  return (
                    <button
                      key={ang.id}
                      type="button"
                      onClick={() => {
                        setAutoRotate(false);
                        setCameraAngle(ang.id);
                        setCameraPose((prev) => ({ pos: ang.pos, nonce: prev.nonce + 1 }));
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? activePreset.isDark
                            ? 'bg-[#2B3445] text-white'
                            : 'bg-[#FFFFFF] text-[#111318] shadow-xs'
                          : subtleText
                      }`}
                    >
                      {ang.label}
                    </button>
                  );
                })}
              </div>

              <span
                aria-hidden="true"
                className={`mx-1 hidden h-4 w-px sm:inline-block ${
                  activePreset.isDark ? 'bg-white/15' : 'bg-[#E4E7EC]'
                }`}
              />

              <div
                role="group"
                aria-label="Lighting preset"
                className={`flex items-center gap-0.5 rounded-lg p-0.5 ${
                  activePreset.isDark ? 'bg-white/8' : 'bg-[#F2F4F7]'
                }`}
              >
                {(Object.keys(LIGHTING_PRESETS) as LightingPreset[]).map((id) => {
                  const cfg = LIGHTING_PRESETS[id];
                  const active = preset === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreset(id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? activePreset.isDark
                            ? 'bg-[#2B3445] text-white'
                            : 'bg-[#FFFFFF] text-[#111318] shadow-xs'
                          : subtleText
                      }`}
                    >
                      {cfg.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
