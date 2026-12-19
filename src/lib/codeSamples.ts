export interface CodeSampleItem {
  id: string;
  title: string;
  group: 'svg' | 'mixed';
  languageLabel: string;
  description: string;
  code: string;
  mode?: 'scene' | 'animate';
}

export const PHASE4_SAMPLES: CodeSampleItem[] = [
  // 5 Exact SVG / Path samples (deterministic SVGLoader + ExtrudeGeometry, zero AI)
  {
    id: 'svg_star',
    title: 'Studio Star Emblem',
    group: 'svg',
    languageLabel: 'SVG',
    description: 'Exact 5-point star extruded with bevel',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <path fill="#2563EB" d="M 100 18 L 124 72 L 182 76 L 138 115 L 152 174 L 100 142 L 48 174 L 62 115 L 18 76 L 76 72 Z" />
</svg>`,
  },
  {
    id: 'svg_gear',
    title: 'Geometric Gear',
    group: 'svg',
    languageLabel: 'SVG',
    description: 'Outer teeth + inner cutout hole',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <path fill="#475467" d="M 88 20 H 112 L 116 42 A 60 60 0 0 1 134 50 L 152 38 L 169 55 L 157 73 A 60 60 0 0 1 165 91 L 187 95 V 119 L 165 123 A 60 60 0 0 1 157 141 L 169 159 L 152 176 L 134 164 A 60 60 0 0 1 116 172 L 112 194 H 88 L 84 172 A 60 60 0 0 1 66 164 L 48 176 L 31 159 L 43 141 A 60 60 0 0 1 35 123 L 13 119 V 95 L 35 91 A 60 60 0 0 1 43 73 L 31 55 L 48 38 L 66 50 A 60 60 0 0 1 84 42 Z M 100 74 A 33 33 0 1 0 100 140 A 33 33 0 1 0 100 74 Z" />
</svg>`,
  },
  {
    id: 'svg_raw_arch',
    title: 'Raw Path: Beveled Arch',
    group: 'svg',
    languageLabel: 'SVG Path',
    description: 'Bare d-string auto-wrapped into SVG',
    code: `M 40 170 L 40 90 C 40 40 160 40 160 90 L 160 170 L 125 170 L 125 100 C 125 78 75 78 75 100 L 75 170 Z`,
  },
  {
    id: 'svg_hexagon',
    title: 'Brand Hexagon Crest',
    group: 'svg',
    languageLabel: 'SVG',
    description: 'Multi-path layered emblem',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <polygon fill="#111318" points="100,15 174,57 174,143 100,185 26,143 26,57" />
  <polygon fill="#3B82F6" points="100,45 148,73 148,127 100,155 52,127 52,73" />
</svg>`,
  },
  {
    id: 'svg_wave',
    title: 'Cubic Bezier Ribbon',
    group: 'svg',
    languageLabel: 'SVG',
    description: 'Smooth vector curve ribbon',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140">
  <path fill="#0D9488" d="M 15 95 C 50 20, 95 20, 120 70 C 145 115, 175 95, 185 45 L 185 82 C 165 130, 130 130, 105 88 C 80 46, 48 56, 15 120 Z" />
</svg>`,
  },

  // 5 Mixed-language samples (AI adapter -> sandboxed Three.js scene/animation)
  {
    id: 'mix_python_spiral',
    title: 'Python Helical Tower',
    group: 'mixed',
    languageLabel: 'Python',
    description: 'Parametric helix translated to 3D',
    code: `import math

def build_spiral(turns=4, points=48):
    coords = []
    for i in range(points):
        t = (i / points) * turns * math.pi * 2
        coords.append((math.cos(t) * 1.1, i * 0.06, math.sin(t) * 1.1))
    return coords`,
  },
  {
    id: 'mix_glsl_wave',
    title: 'GLSL Ripple Field',
    group: 'mixed',
    languageLabel: 'GLSL',
    description: 'Vertex wave shader inspiration',
    code: `uniform float uTime;
void main() {
  vec3 pos = position;
  pos.y += sin(pos.x * 2.5 + uTime * 2.0) * 0.25;
  pos.y += cos(pos.z * 2.5 + uTime * 1.6) * 0.25;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`,
  },
  {
    id: 'mix_js_orrery',
    title: 'JS Planetary Ring',
    group: 'mixed',
    languageLabel: 'JavaScript',
    description: 'Orbiting metallic spheres + ring',
    code: `const planet = new THREE.Mesh(
  new THREE.SphereGeometry(0.65, 32, 32),
  new THREE.MeshStandardMaterial({ color: '#c2593f', roughness: 0.35, metalness: 0.3 })
);
planet.position.y = 0.9;
root.add(planet);

const ring = new THREE.Mesh(
  new THREE.TorusGeometry(1.25, 0.06, 16, 72),
  new THREE.MeshStandardMaterial({ color: '#c9a24b', roughness: 0.25, metalness: 0.85 })
);
ring.position.y = 0.9;
ring.rotation.x = Math.PI * 0.36;
root.add(ring);

return function onFrame(t) {
  root.rotation.y = t * 0.55;
  ring.rotation.z = t * 0.25;
};`,
  },
  {
    id: 'mix_html_bento',
    title: 'HTML/CSS Bento Stack',
    group: 'mixed',
    languageLabel: 'HTML',
    description: 'Layered architectural card layout',
    code: `<div class="bento-grid">
  <section class="hero-card">Main Feature Slab</section>
  <article class="metric-card">Top Right Module</article>
  <article class="metric-card">Bottom Right Module</article>
</div>`,
  },
  {
    id: 'mix_prompt_animate',
    title: 'Float & Rotate on Scroll',
    group: 'mixed',
    languageLabel: 'Prompt',
    description: 'Animate an existing 3D model',
    mode: 'animate',
    code: `float smoothly up and down while rotating on scroll and tilting slightly toward the mouse pointer`,
  },
];
