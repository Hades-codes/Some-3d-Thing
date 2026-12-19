import { FONT_PAIRINGS } from './fontLab.ts';
import {
  escapeHtml,
  normalizePortfolioDocument,
  sanitizeTextSlug,
  type PortfolioDocument,
} from './portfolioSchema.ts';

function getFontPairing(id: string) {
  return FONT_PAIRINGS.find((f) => f.id === id) ?? FONT_PAIRINGS[0];
}

export function generateOgImageSvg(doc: PortfolioDocument): string {
  const { bg, surface, ink, muted, accent } = doc.theme.palette;
  const title = escapeHtml(doc.brandName);
  const subtitle = escapeHtml(doc.tagline.slice(0, 76));
  const role = escapeHtml(doc.seo.jobTitle);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" role="img" aria-label="${title} social card">
  <rect width="1200" height="630" fill="${bg}"/>
  <rect x="48" y="48" width="1104" height="534" rx="20" fill="${surface}" stroke="${accent}" stroke-opacity="0.24" stroke-width="2"/>
  <circle cx="965" cy="315" r="150" fill="${accent}" fill-opacity="0.2"/>
  <circle cx="965" cy="315" r="92" fill="${accent}" fill-opacity="0.45"/>
  <text x="108" y="180" fill="${accent}" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="600" letter-spacing="2">${role.toUpperCase()}</text>
  <text x="108" y="290" fill="${ink}" font-family="system-ui, -apple-system, sans-serif" font-size="76" font-weight="700">${title}</text>
  <text x="108" y="365" fill="${muted}" font-family="system-ui, -apple-system, sans-serif" font-size="28">${subtitle}</text>
  <text x="108" y="510" fill="${muted}" font-family="monospace" font-size="20">${escapeHtml(doc.seo.location || 'Portfolio')} · Built with free-license fonts</text>
</svg>`;
}

export function generateHeroFallbackSvg(doc: PortfolioDocument): string {
  const { bg, surface, ink, accent } = doc.theme.palette;
  const label = escapeHtml(doc.hero3D.fallbackLabel);
  const shape = doc.hero3D.shape;
  const shapeMarkup =
    shape === 'vase'
      ? `<path d="M265 140 C285 200, 340 240, 330 340 C320 405, 290 420, 260 420 C230 420, 200 405, 190 340 C180 240, 235 200, 255 140 Z" fill="${accent}" fill-opacity="0.82"/>`
      : shape === 'torusKnot'
        ? `<g fill="none" stroke="${accent}" stroke-width="18" stroke-linecap="round"><ellipse cx="260" cy="270" rx="115" ry="52" transform="rotate(-28 260 270)" stroke-opacity="0.85"/><ellipse cx="260" cy="270" rx="115" ry="52" transform="rotate(28 260 270)" stroke-opacity="0.55"/><ellipse cx="260" cy="270" rx="58" ry="118" stroke-opacity="0.72"/></g>`
        : shape === 'icosahedron'
          ? `<polygon points="260,130 375,205 345,345 175,345 145,205" fill="${accent}" fill-opacity="0.72"/><polygon points="260,130 345,345 175,345" fill="${ink}" fill-opacity="0.16"/>`
          : `<rect x="195" y="130" width="130" height="270" rx="12" fill="${accent}" fill-opacity="0.84"/><rect x="215" y="150" width="90" height="230" rx="6" fill="${ink}" fill-opacity="0.14"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 520" width="520" height="520" role="img" aria-label="${label}">
  <rect width="520" height="520" rx="28" fill="${surface}"/>
  <circle cx="260" cy="270" r="175" fill="${accent}" fill-opacity="0.14"/>
  <ellipse cx="260" cy="430" rx="120" ry="18" fill="${ink}" fill-opacity="0.12"/>
  ${shapeMarkup}
  <rect x="32" y="458" width="456" height="34" rx="8" fill="${bg}" fill-opacity="0.88"/>
  <text x="260" y="480" text-anchor="middle" fill="${ink}" font-family="system-ui, sans-serif" font-size="13">${escapeHtml(doc.theme.name)} · Lightweight 3D poster</text>
</svg>`;
}

export function generateEditableReactCode(inputDoc: PortfolioDocument): string {
  const doc = normalizePortfolioDocument(inputDoc);
  const font = getFontPairing(doc.theme.fontPairingId);
  const hero = doc.sections.find((s) => s.type === 'hero') ?? doc.sections[0];

  return `'use client';

import React, { useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Float, OrbitControls } from '@react-three/drei';
import gsap from 'gsap';

export interface HeroConfig {
  brandName: string;
  headline: string;
  subheading: string;
  ctaLabel: string;
  headingScale: number;
  shape: '${doc.hero3D.shape}';
  color: string;
  placement: '${doc.hero3D.placement}';
}

const HERO_DATA: HeroConfig = {
  brandName: ${JSON.stringify(doc.brandName)},
  headline: ${JSON.stringify(hero.heading)},
  subheading: ${JSON.stringify(hero.subheading ?? doc.tagline)},
  ctaLabel: ${JSON.stringify(hero.ctaLabel ?? 'View work')},
  headingScale: ${doc.theme.headingScale},
  shape: ${JSON.stringify(doc.hero3D.shape)},
  color: ${JSON.stringify(doc.hero3D.color)},
  placement: ${JSON.stringify(doc.hero3D.placement)},
};

function SculptureMesh({ shape, color }: { shape: HeroConfig['shape']; color: string }) {
  return (
    <Float speed={${doc.hero3D.floatSpeed}} rotationIntensity={0.45} floatIntensity={0.55}>
      <mesh castShadow receiveShadow>
        {shape === 'torusKnot' && <torusKnotGeometry args={[0.95, 0.28, 128, 24]} />}
        {shape === 'icosahedron' && <icosahedronGeometry args={[1.25, 0]} />}
        {shape === 'vase' && <cylinderGeometry args={[0.58, 0.92, 2.0, 40]} />}
        {(shape === 'monolith' || shape === 'custom_glb') && <boxGeometry args={[1.15, 2.1, 0.68]} />}
        <meshStandardMaterial
          color={color}
          metalness={${doc.hero3D.metalness}}
          roughness={${doc.hero3D.roughness}}
        />
      </mesh>
    </Float>
  );
}

export function PortfolioHeroPreview() {
  const [useStaticFallback, setUseStaticFallback] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lowPower =
      typeof navigator !== 'undefined' &&
      (navigator.hardwareConcurrency || 4) <= 2;
    if (prefersReduced || lowPower) {
      setUseStaticFallback(true);
      return;
    }
    gsap.fromTo(
      '.portfolio-hero-copy',
      { y: 18, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.7, ease: 'power3.out' },
    );
  }, []);

  return (
    <section
      className="relative grid min-h-[72vh] items-center gap-10 px-8 py-16 lg:grid-cols-2"
      style={{
        backgroundColor: ${JSON.stringify(doc.theme.palette.bg)},
        color: ${JSON.stringify(doc.theme.palette.ink)},
        fontFamily: ${JSON.stringify(`"${font.body}", system-ui, sans-serif`)},
      }}
    >
      <div className="portfolio-hero-copy relative z-10 space-y-5">
        <p className="text-sm font-medium uppercase tracking-widest" style={{ color: ${JSON.stringify(doc.theme.palette.accent)} }}>
          {HERO_DATA.brandName}
        </p>
        <h1
          className="font-semibold leading-tight tracking-tight"
          style={{
            fontFamily: ${JSON.stringify(`"${font.heading}", system-ui, sans-serif`)},
            fontSize: \`\${(3.2 * HERO_DATA.headingScale).toFixed(2)}rem\`,
          }}
        >
          {HERO_DATA.headline}
        </h1>
        <p className="max-w-xl text-base leading-relaxed" style={{ color: ${JSON.stringify(doc.theme.palette.muted)} }}>
          {HERO_DATA.subheading}
        </p>
        <a
          href="#projects"
          className="inline-flex items-center px-5 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            backgroundColor: ${JSON.stringify(doc.theme.palette.accent)},
            color: ${JSON.stringify(doc.theme.palette.accentInk)},
            borderRadius: ${doc.theme.radiusPx},
          }}
        >
          {HERO_DATA.ctaLabel}
        </a>
      </div>

      <div className="relative h-[380px] w-full overflow-hidden" style={{ borderRadius: ${Math.max(8, doc.theme.radiusPx)} }}>
        {useStaticFallback || !${doc.hero3D.enabled} ? (
          <img
            src="/hero-fallback.svg"
            alt={${JSON.stringify(doc.hero3D.fallbackLabel)}}
            loading="lazy"
            className="h-full w-full object-contain"
          />
        ) : (
          <Canvas dpr={[1, 1.5]} camera={{ position: [0, 0.3, 4.4], fov: 42 }}>
            <ambientLight intensity={0.75} />
            <directionalLight position={[4, 6, 4]} intensity={1.3} />
            <SculptureMesh shape={HERO_DATA.shape} color={HERO_DATA.color} />
            <OrbitControls enableZoom={false} enablePan={false} />
          </Canvas>
        )}
      </div>
    </section>
  );
}
`;
}

/**
 * Generates a complete, clean, buildable Next.js App Router + React + TypeScript
 * + Tailwind project file map owned 100% by the user.
 */
export function generateNextProjectFiles(inputDoc: PortfolioDocument): Record<string, string> {
  const doc = normalizePortfolioDocument(inputDoc);
  const font = getFontPairing(doc.theme.fontPairingId);
  const slug = sanitizeTextSlug(doc.slug || doc.brandName);
  const ogSvg = generateOgImageSvg(doc);
  const fallbackSvg = generateHeroFallbackSvg(doc);

  const spacingClass =
    doc.theme.spacingDensity === 'airy'
      ? 'py-24'
      : doc.theme.spacingDensity === 'compact'
        ? 'py-12'
        : 'py-16';

  const packageJson = JSON.stringify(
    {
      name: `${slug}-portfolio`,
      version: '1.0.0',
      private: true,
      scripts: {
        dev: 'next dev',
        build: 'next build',
        start: 'next start',
      },
      dependencies: {
        '@react-three/drei': '^10.0.0',
        '@react-three/fiber': '^9.0.0',
        gsap: '^3.13.0',
        next: '^15.2.0',
        react: '^19.0.0',
        'react-dom': '^19.0.0',
        three: '^0.175.0',
      },
      devDependencies: {
        '@tailwindcss/postcss': '^4.0.0',
        '@types/node': '^22.0.0',
        '@types/react': '^19.0.0',
        '@types/react-dom': '^19.0.0',
        '@types/three': '^0.175.0',
        tailwindcss: '^4.0.0',
        typescript: '^5.7.0',
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        lib: ['dom', 'dom.iterable', 'esnext'],
        allowJs: true,
        skipLibCheck: true,
        strict: true,
        noEmit: true,
        esModuleInterop: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        resolveJsonModule: true,
        isolatedModules: true,
        jsx: 'preserve',
        plugins: [{ name: 'next' }],
      },
      include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'],
      exclude: ['node_modules'],
    },
    null,
    2,
  );

  const nextConfig = `/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
};
export default nextConfig;
`;

  const postcssConfig = `const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};
export default config;
`;

  const globalsCss = `@import "tailwindcss";

:root {
  --bg: ${doc.theme.palette.bg};
  --surface: ${doc.theme.palette.surface};
  --ink: ${doc.theme.palette.ink};
  --muted: ${doc.theme.palette.muted};
  --accent: ${doc.theme.palette.accent};
  --accent-ink: ${doc.theme.palette.accentInk};
  --radius: ${doc.theme.radiusPx}px;
}

html {
  scroll-behavior: smooth;
  background: var(--bg);
  color: var(--ink);
}

body {
  background: var(--bg);
  color: var(--ink);
  font-family: "${font.body}", system-ui, -apple-system, sans-serif;
}

h1, h2, h3 {
  font-family: "${font.heading}", system-ui, -apple-system, sans-serif;
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
`;

  const layoutTsx = `import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: ${JSON.stringify(doc.seo.title)},
  description: ${JSON.stringify(doc.seo.description)},
  alternates: { canonical: ${JSON.stringify(doc.seo.canonicalUrl)} },
  openGraph: {
    type: 'website',
    title: ${JSON.stringify(doc.seo.title)},
    description: ${JSON.stringify(doc.seo.description)},
    images: [{ url: '/og-image.svg', width: 1200, height: 630, alt: ${JSON.stringify(doc.brandName)} }],
  },
  twitter: {
    card: 'summary_large_image',
    title: ${JSON.stringify(doc.seo.title)},
    description: ${JSON.stringify(doc.seo.description)},
    images: ['/og-image.svg'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const personJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: ${JSON.stringify(doc.seo.authorName)},
    jobTitle: ${JSON.stringify(doc.seo.jobTitle)},
    description: ${JSON.stringify(doc.seo.description)},
    url: ${JSON.stringify(doc.seo.canonicalUrl)},
  };

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={${JSON.stringify(font.googleFontsUrl)}} />
        <script type="application/ld+json">{JSON.stringify(personJsonLd)}</script>
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
`;

  const heroSceneTsx = `'use client';

import React, { useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Float, OrbitControls } from '@react-three/drei';
import { PORTFOLIO_DATA } from '../data/portfolioData';

function HeroSculpture() {
  const { shape, color, metalness, roughness, floatSpeed } = PORTFOLIO_DATA.hero3D;
  return (
    <Float speed={floatSpeed} rotationIntensity={0.35} floatIntensity={0.5}>
      <mesh>
        {shape === 'torusKnot' && <torusKnotGeometry args={[0.92, 0.26, 96, 20]} />}
        {shape === 'icosahedron' && <icosahedronGeometry args={[1.22, 0]} />}
        {shape === 'vase' && <cylinderGeometry args={[0.56, 0.9, 1.95, 36]} />}
        {(shape === 'monolith' || shape === 'custom_glb') && <boxGeometry args={[1.1, 2.0, 0.65]} />}
        <meshStandardMaterial color={color} metalness={metalness} roughness={roughness} />
      </mesh>
    </Float>
  );
}

export function HeroScene() {
  const [staticMode, setStaticMode] = useState(true);

  useEffect(() => {
    const prefersReduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lowPower = (navigator.hardwareConcurrency || 4) <= 2;
    const glCanvas = document.createElement('canvas');
    const hasWebGL = Boolean(
      glCanvas.getContext('webgl2') || glCanvas.getContext('webgl'),
    );
    if (PORTFOLIO_DATA.hero3D.enabled && hasWebGL && !prefersReduced && !lowPower) {
      setStaticMode(false);
    }
  }, []);

  if (staticMode) {
    return (
      <img
        src="/hero-fallback.svg"
        alt={PORTFOLIO_DATA.hero3D.fallbackLabel}
        loading="lazy"
        className="h-full w-full object-contain"
      />
    );
  }

  return (
    <Canvas dpr={[1, 1.5]} camera={{ position: [0, 0.25, 4.3], fov: 42 }}>
      <ambientLight intensity={0.75} />
      <directionalLight position={[4, 6, 4]} intensity={1.25} />
      <HeroSculpture />
      <OrbitControls enableZoom={false} enablePan={false} />
    </Canvas>
  );
}
`;

  const portfolioMotionTsx = `'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';

export function PortfolioMotion({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || !containerRef.current) return;
    const nodes = containerRef.current.querySelectorAll('[data-reveal]');
    gsap.fromTo(
      nodes,
      { y: 16, opacity: 0 },
      { y: 0, opacity: 1, stagger: 0.08, duration: 0.55, ease: 'power2.out' },
    );
  }, []);

  return <div ref={containerRef}>{children}</div>;
}
`;

  const dataTs = `export const PORTFOLIO_DATA = ${JSON.stringify(doc, null, 2)} as const;
`;

  const pageTsx = `import React from 'react';
import { PORTFOLIO_DATA } from '../data/portfolioData';
import { HeroScene } from '../components/HeroScene';
import { PortfolioMotion } from '../components/PortfolioMotion';

export default function PortfolioPage() {
  const visible = PORTFOLIO_DATA.sections.filter((s) => s.visible);
  const hero = visible.find((s) => s.type === 'hero');
  const about = visible.find((s) => s.type === 'about');
  const projectsSec = visible.find((s) => s.type === 'projects');
  const skillsSec = visible.find((s) => s.type === 'skills');
  const expSec = visible.find((s) => s.type === 'experience');
  const contactSec = visible.find((s) => s.type === 'contact');

  return (
    <PortfolioMotion>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-[var(--accent)] focus:px-4 focus:py-2 focus:text-[var(--accent-ink)]"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-black/10 bg-[var(--bg)]/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <a href="#top" className="text-sm font-semibold tracking-tight">
            {PORTFOLIO_DATA.brandName}
          </a>
          <nav aria-label="Primary navigation" className="flex items-center gap-6 text-sm">
            {about && <a href="#about" className="hover:underline">About</a>}
            {projectsSec && <a href="#projects" className="hover:underline">Projects</a>}
            {skillsSec && <a href="#skills" className="hover:underline">Skills</a>}
            {contactSec && (
              <a
                href="#contact"
                className="px-3 py-1.5 font-medium"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-ink)',
                  borderRadius: 'var(--radius)',
                }}
              >
                Contact
              </a>
            )}
          </nav>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl px-6">
        {hero && (
          <section
            id="top"
            className="grid min-h-[70vh] items-center gap-12 ${spacingClass} lg:grid-cols-2"
          >
            <div data-reveal className="space-y-6">
              <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--accent)' }}>
                {PORTFOLIO_DATA.seo.jobTitle}
              </p>
              <h1
                className="font-semibold leading-[1.08] tracking-tight"
                style={{ fontSize: 'clamp(2.2rem, 5vw, 4.1rem)' }}
              >
                {hero.heading}
              </h1>
              {hero.subheading && (
                <p className="max-w-xl text-lg leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {hero.subheading}
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                <a
                  href="#projects"
                  className="px-5 py-3 text-sm font-semibold"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-ink)',
                    borderRadius: 'var(--radius)',
                  }}
                >
                  {hero.ctaLabel || 'View work'}
                </a>
                <a
                  href="#contact"
                  className="border border-current/25 px-5 py-3 text-sm font-semibold"
                  style={{ borderRadius: 'var(--radius)' }}
                >
                  {hero.secondaryCtaLabel || 'Get in touch'}
                </a>
              </div>
            </div>
            <div data-reveal className="h-[380px] overflow-hidden" style={{ borderRadius: 'var(--radius)' }}>
              <HeroScene />
            </div>
          </section>
        )}

        {about && (
          <section id="about" className="border-t border-black/10 ${spacingClass}">
            <div data-reveal className="grid gap-8 lg:grid-cols-[260px_1fr]">
              <h2 className="text-2xl font-semibold tracking-tight">{about.heading}</h2>
              <p className="max-w-2xl text-lg leading-relaxed" style={{ color: 'var(--muted)' }}>
                {about.body}
              </p>
            </div>
          </section>
        )}

        {projectsSec && (
          <section id="projects" className="border-t border-black/10 ${spacingClass}">
            <div data-reveal className="mb-10">
              <h2 className="text-3xl font-semibold tracking-tight">{projectsSec.heading}</h2>
              {projectsSec.subheading && (
                <p className="mt-2 max-w-2xl" style={{ color: 'var(--muted)' }}>
                  {projectsSec.subheading}
                </p>
              )}
            </div>
            <div className="grid gap-6 md:grid-cols-3">
              {PORTFOLIO_DATA.projects.map((project) => {
                const asset = PORTFOLIO_DATA.assets.find((a) => a.id === project.assetId);
                return (
                  <article
                    key={project.id}
                    data-reveal
                    className="flex flex-col overflow-hidden border border-black/10"
                    style={{ backgroundColor: 'var(--surface)', borderRadius: 'var(--radius)' }}
                  >
                    {asset && (
                      <img
                        src={asset.url}
                        alt={asset.alt}
                        loading="lazy"
                        className="h-44 w-full object-cover"
                      />
                    )}
                    <div className="flex flex-1 flex-col gap-3 p-5">
                      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
                        <span>{project.role}</span>
                        <span>{project.year}</span>
                      </div>
                      <h3 className="text-lg font-semibold">{project.title}</h3>
                      <p className="text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                        {project.summary}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {skillsSec && (
          <section id="skills" className="border-t border-black/10 ${spacingClass}">
            <h2 className="mb-8 text-3xl font-semibold tracking-tight">{skillsSec.heading}</h2>
            <div className="grid gap-6 md:grid-cols-2">
              {PORTFOLIO_DATA.skills.map((group) => (
                <div
                  key={group.id}
                  className="border border-black/10 p-6"
                  style={{ backgroundColor: 'var(--surface)', borderRadius: 'var(--radius)' }}
                >
                  <h3 className="mb-3 text-base font-semibold">{group.category}</h3>
                  <ul className="space-y-1.5 text-sm" style={{ color: 'var(--muted)' }}>
                    {group.items.map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {expSec && (
          <section id="experience" className="border-t border-black/10 ${spacingClass}">
            <h2 className="mb-8 text-3xl font-semibold tracking-tight">{expSec.heading}</h2>
            <div className="divide-y divide-black/10 border-t border-b border-black/10">
              {PORTFOLIO_DATA.experience.map((item) => (
                <div key={item.id} className="grid gap-2 py-5 md:grid-cols-[200px_1fr]">
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>{item.period}</span>
                  <div>
                    <h3 className="text-base font-semibold">
                      {item.role} · {item.company}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                      {item.summary}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {contactSec && (
          <section id="contact" className="border-t border-black/10 ${spacingClass}">
            <div className="grid gap-8 lg:grid-cols-2">
              <div>
                <h2 className="text-3xl font-semibold tracking-tight">{contactSec.heading}</h2>
                <p className="mt-3 max-w-md text-base leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {contactSec.body}
                </p>
                <p className="mt-4 text-sm font-medium">{PORTFOLIO_DATA.seo.contactEmail}</p>
              </div>
              <form
                aria-label="Contact form"
                action={\`mailto:\${PORTFOLIO_DATA.seo.contactEmail}\`}
                method="post"
                className="space-y-4 border border-black/10 p-6"
                style={{ backgroundColor: 'var(--surface)', borderRadius: 'var(--radius)' }}
              >
                <label className="block text-sm font-medium">
                  Name
                  <input
                    name="name"
                    required
                    className="mt-1 w-full border border-black/15 bg-[var(--bg)] px-3 py-2 text-sm"
                    style={{ borderRadius: 'var(--radius)' }}
                  />
                </label>
                <label className="block text-sm font-medium">
                  Message
                  <textarea
                    name="message"
                    rows={3}
                    required
                    className="mt-1 w-full border border-black/15 bg-[var(--bg)] px-3 py-2 text-sm"
                    style={{ borderRadius: 'var(--radius)' }}
                  />
                </label>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-sm font-semibold"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-ink)',
                    borderRadius: 'var(--radius)',
                  }}
                >
                  {contactSec.ctaLabel || 'Send message'}
                </button>
              </form>
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-black/10 py-10 text-xs" style={{ color: 'var(--muted)' }}>
        <div className="mx-auto max-w-6xl space-y-2 px-6">
          <p>© {new Date().getFullYear()} {PORTFOLIO_DATA.brandName}. {PORTFOLIO_DATA.seo.location}.</p>
          <p>
            Typography: {${JSON.stringify(`${font.heading} / ${font.body} / ${font.accent}`)}} (Google Fonts, OFL/Apache).
          </p>
          {PORTFOLIO_DATA.assets.map((asset) => (
            <p key={asset.id}>Asset credit: {asset.attributionText} ({asset.license}).</p>
          ))}
        </div>
      </footer>
    </PortfolioMotion>
  );
}
`;

  const creditsMd = `# Credits & Licenses

## Free-License Fonts (Google Fonts)
- Heading: **${font.heading}**
- Body: **${font.body}**
- Accent: **${font.accent}**
- Stylesheet: ${font.googleFontsUrl}

## Assets & Attributions
${doc.assets
  .map(
    (a) =>
      `- **${a.label}** — ${a.attributionText} | License: ${a.license}${a.attributionUrl ? ` | ${a.attributionUrl}` : ''}`,
  )
  .join('\n') || '- All vector posters generated locally (CC0).'}
`;

  const readmeMd = `# ${doc.brandName} Portfolio

Generated by Forma3D Portfolio Builder. You own 100% of this source code.

## Run locally
\`\`\`bash
npm install
npm run dev
\`\`\`

## Build for production
\`\`\`bash
npm run build
npm start
\`\`\`

## Included safeguards
- Real semantic HTML headings, skip link, keyboard focus rings, and \`prefers-reduced-motion\` fallbacks
- Automatic lightweight static poster (\`/hero-fallback.svg\`) when WebGL is unavailable or on weak devices
- SEO metadata, OpenGraph/Twitter tags, JSON-LD Person schema, and \`/og-image.svg\`
- Free-license fonts and documented asset credits in \`CREDITS.md\`
`;

  return {
    'package.json': packageJson,
    'tsconfig.json': tsconfig,
    'next.config.mjs': nextConfig,
    'postcss.config.mjs': postcssConfig,
    'src/app/globals.css': globalsCss,
    'src/app/layout.tsx': layoutTsx,
    'src/app/page.tsx': pageTsx,
    'src/components/HeroScene.tsx': heroSceneTsx,
    'src/components/PortfolioMotion.tsx': portfolioMotionTsx,
    'src/data/portfolioData.ts': dataTs,
    'public/og-image.svg': ogSvg,
    'public/hero-fallback.svg': fallbackSvg,
    'CREDITS.md': creditsMd,
    'README.md': readmeMd,
  };
}
