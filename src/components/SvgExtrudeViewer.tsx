import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import {
  normalizeSvgInput,
  type SvgExtrudeSettings,
} from '../shared/codeTo3D.ts';

interface ExtrudedSvgMeshProps {
  svgCode: string;
  settings: SvgExtrudeSettings;
  onStats?: (stats: { shapes: number; triangles: number; error: string | null }) => void;
}

function ExtrudedSvgMesh({ svgCode, settings, onStats }: ExtrudedSvgMeshProps) {
  const groupRef = useRef<THREE.Group | null>(null);

  const built = useMemo(() => {
    try {
      const normalized = normalizeSvgInput(svgCode);
      const loader = new SVGLoader();
      const parsed = loader.parse(normalized);

      const items: Array<{ geometry: THREE.BufferGeometry; color: string }> = [];
      let totalShapes = 0;
      let totalTriangles = 0;

      for (const path of parsed.paths) {
        const style = path.userData?.style as { fill?: string } | undefined;
        const fill = style?.fill;
        if (fill === 'none') continue;
        const shapes = SVGLoader.createShapes(path);
        for (const shape of shapes) {
          totalShapes += 1;
          const geometry = new THREE.ExtrudeGeometry(shape, {
            depth: Math.max(0.05, Math.min(2.0, settings.depth)) * 40,
            bevelEnabled: settings.bevelEnabled,
            bevelThickness: settings.bevelEnabled ? settings.bevelThickness * 40 : 0,
            bevelSize: settings.bevelEnabled ? settings.bevelSize * 40 : 0,
            bevelSegments: Math.max(1, Math.min(6, settings.bevelSegments)),
            curveSegments: 16,
          });
          geometry.computeVertexNormals();
          const pos = geometry.getAttribute('position');
          if (geometry.index) totalTriangles += geometry.index.count / 3;
          else if (pos) totalTriangles += pos.count / 3;
          items.push({
            geometry,
            color: settings.colorHex || (typeof fill === 'string' && fill.startsWith('#') ? fill : '#2563EB'),
          });
        }
      }

      if (items.length === 0) {
        return { items: [], scale: 1, offset: [0, 0, 0] as [number, number, number], shapes: 0, triangles: 0, error: 'No closed SVG shapes detected. Try adding a fill or closing paths with Z.' };
      }

      // Compute combined bounds across all extruded shapes and normalize to studio scale
      const box = new THREE.Box3();
      const tempMat = new THREE.Matrix4().makeScale(1, -1, 1);
      for (const it of items) {
        it.geometry.applyMatrix4(tempMat);
        it.geometry.computeBoundingBox();
        if (it.geometry.boundingBox) box.union(it.geometry.boundingBox);
      }

      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const scale = 1.95 / maxDim;
      const offset: [number, number, number] = [
        -center.x * scale,
        -box.min.y * scale + 0.25,
        -center.z * scale,
      ];

      return { items, scale, offset, shapes: totalShapes, triangles: Math.round(totalTriangles), error: null };
    } catch (err) {
      return {
        items: [],
        scale: 1,
        offset: [0, 0, 0] as [number, number, number],
        shapes: 0,
        triangles: 0,
        error: err instanceof Error ? err.message : 'Unable to parse SVG geometry.',
      };
    }
  }, [
    svgCode,
    settings.depth,
    settings.bevelEnabled,
    settings.bevelThickness,
    settings.bevelSize,
    settings.bevelSegments,
    settings.colorHex,
  ]);

  useEffect(() => {
    onStats?.({ shapes: built.shapes, triangles: built.triangles, error: built.error });
  }, [built.shapes, built.triangles, built.error, onStats]);

  useEffect(() => {
    return () => {
      for (const it of built.items) {
        it.geometry.dispose();
      }
    };
  }, [built.items]);

  const materialProps = useMemo(() => {
    switch (settings.finish) {
      case 'metal':
        return { roughness: 0.22, metalness: 0.9, opacity: 1, transparent: false };
      case 'matte':
        return { roughness: 0.88, metalness: 0.04, opacity: 1, transparent: false };
      case 'glass':
        return { roughness: 0.12, metalness: 0.05, opacity: 0.68, transparent: true };
      case 'glossy':
      default:
        return { roughness: 0.24, metalness: 0.14, opacity: 1, transparent: false };
    }
  }, [settings.finish]);

  useFrame((state, rawDelta) => {
    const group = groupRef.current;
    if (!group) return;
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.getElapsedTime();

    if (settings.animation === 'rotate') {
      group.rotation.y += dt * 0.65;
      group.position.y = THREE.MathUtils.damp(group.position.y, 0, 6, dt);
    } else if (settings.animation === 'float') {
      group.position.y = Math.sin(t * 1.6) * 0.15;
      group.rotation.z = Math.sin(t * 1.1) * 0.05;
    } else if (settings.animation === 'mouse_reactive') {
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, state.pointer.x * 0.65, 6, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, -state.pointer.y * 0.35, 6, dt);
    } else if (settings.animation === 'scroll_driven') {
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, settings.scrollProgress * Math.PI * 2, 7, dt);
    } else {
      group.position.y = THREE.MathUtils.damp(group.position.y, 0, 6, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, 0, 6, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 6, dt);
    }
  });

  if (built.items.length === 0) return null;

  return (
    <group ref={groupRef}>
      <group scale={built.scale} position={built.offset}>
        {built.items.map((item, idx) => (
          <mesh key={idx} geometry={item.geometry} castShadow receiveShadow>
            <meshStandardMaterial
              color={item.color}
              roughness={materialProps.roughness}
              metalness={materialProps.metalness}
              transparent={materialProps.transparent}
              opacity={materialProps.opacity}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
}

interface SvgExtrudeViewerProps {
  svgCode: string;
  settings: SvgExtrudeSettings;
}

export function SvgExtrudeViewer({ svgCode, settings }: SvgExtrudeViewerProps) {
  const [stats, setStats] = useState<{ shapes: number; triangles: number; error: string | null }>({
    shapes: 0,
    triangles: 0,
    error: null,
  });

  return (
    <div className="relative h-[440px] w-full overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#ECEEF1]">
      <Canvas camera={{ position: [0, 1.8, 3.8], fov: 38 }} dpr={[1, 2]}>
        <color attach="background" args={['#ECEEF1']} />
        <Environment resolution={256} frames={1} environmentIntensity={0.75}>
          <Lightformer form="rect" intensity={2.2} position={[0, 6, 3]} scale={[8, 4, 1]} />
          <Lightformer form="rect" intensity={1.4} position={[-5, 3, -3]} scale={[6, 4, 1]} />
        </Environment>
        <hemisphereLight args={['#F0F5FF', '#D3D7DF', 1.0]} />
        <directionalLight position={[4.5, 6.2, 4.5]} intensity={2.0} />
        <directionalLight position={[-4, 3, -4]} intensity={0.9} color="#DBEAFE" />
        <gridHelper args={[10, 20, '#BAC2CE', '#D6DBE3']} position={[0, 0, 0]} />
        <Suspense fallback={null}>
          <ExtrudedSvgMesh svgCode={svgCode} settings={settings} onStats={setStats} />
        </Suspense>
        <OrbitControls target={[0, 0.9, 0]} enableDamping maxPolarAngle={Math.PI * 0.495} />
      </Canvas>

      <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-[#DCE1E8] bg-[#FFFFFF]/95 px-2.5 py-1 font-mono text-[11px] text-[#111318] tabular-nums">
        Exact SVG Extrude · {stats.shapes} {stats.shapes === 1 ? 'shape' : 'shapes'} · {stats.triangles.toLocaleString()} tris
      </div>

      {stats.error && (
        <div className="absolute inset-x-3 bottom-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          {stats.error}
        </div>
      )}
    </div>
  );
}
