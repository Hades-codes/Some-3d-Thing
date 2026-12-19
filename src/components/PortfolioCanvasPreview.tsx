import { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Eye,
  EyeOff,
  Monitor,
  Move,
  Smartphone,
  Tablet,
  Zap,
} from 'lucide-react';
import { FONT_PAIRINGS } from '../shared/fontLab.ts';
import type {
  PortfolioDocument,
  PortfolioSectionType,
} from '../shared/portfolioSchema.ts';

export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

interface PortfolioCanvasPreviewProps {
  doc: PortfolioDocument;
  viewport: PreviewViewport;
  onViewportChange: (v: PreviewViewport) => void;
  editMode: boolean;
  onEditModeChange: (v: boolean) => void;
  simulateWeakDevice: boolean;
  onSimulateWeakDeviceChange: (v: boolean) => void;
  selectedSectionType: PortfolioSectionType | null;
  onSelectSection: (t: PortfolioSectionType | null) => void;
  onUpdateDoc: (next: PortfolioDocument, label: string) => void;
}

function HeroSculptureVisual({
  doc,
  staticMode,
}: {
  doc: PortfolioDocument;
  staticMode: boolean;
}) {
  const { shape, color, fallbackLabel, placement } = doc.hero3D;
  const { surface, ink } = doc.theme.palette;

  const isBehind = placement === 'behind_name';
  return (
    <div
      className={`flex items-center justify-center ${
        isBehind ? 'pointer-events-none opacity-35' : ''
      }`}
      aria-label={fallbackLabel}
      role="img"
    >
      <div
        className={`relative flex h-52 w-52 items-center justify-center rounded-2xl border border-black/10 transition-transform duration-500 ${
          staticMode ? '' : 'animate-[spin_18s_linear_infinite]'
        }`}
        style={{
          backgroundColor: isBehind ? 'transparent' : surface,
          borderColor: isBehind ? 'transparent' : undefined,
        }}
      >
        <svg viewBox="0 0 220 220" className="h-44 w-44" aria-hidden="true">
          <circle cx="110" cy="110" r="76" fill={color} fillOpacity="0.16" />
          {shape === 'vase' && (
            <path
              d="M92 38 C100 68, 134 86, 130 144 C126 176, 114 184, 110 184 C106 184, 94 176, 90 144 C86 86, 120 68, 128 38 Z"
              fill={color}
              fillOpacity="0.88"
            />
          )}
          {shape === 'torusKnot' && (
            <g fill="none" stroke={color} strokeWidth="10" strokeLinecap="round">
              <ellipse cx="110" cy="110" rx="64" ry="26" transform="rotate(-28 110 110)" />
              <ellipse cx="110" cy="110" rx="64" ry="26" transform="rotate(28 110 110)" strokeOpacity="0.62" />
              <ellipse cx="110" cy="110" rx="28" ry="64" strokeOpacity="0.78" />
            </g>
          )}
          {shape === 'icosahedron' && (
            <>
              <polygon
                points="110,34 172,76 154,158 66,158 48,76"
                fill={color}
                fillOpacity="0.82"
              />
              <polygon
                points="110,34 154,158 66,158"
                fill={ink}
                fillOpacity="0.14"
              />
            </>
          )}
          {(shape === 'monolith' || shape === 'custom_glb') && (
            <>
              <rect x="76" y="34" width="68" height="150" rx="6" fill={color} fillOpacity="0.88" />
              <rect x="90" y="48" width="40" height="122" rx="3" fill={ink} fillOpacity="0.14" />
            </>
          )}
        </svg>
        {staticMode && (
          <span
            className="absolute bottom-2 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white"
          >
            Static fallback poster
          </span>
        )}
      </div>
    </div>
  );
}

export function PortfolioCanvasPreview({
  doc,
  viewport,
  onViewportChange,
  editMode,
  onEditModeChange,
  simulateWeakDevice,
  onSimulateWeakDeviceChange,
  selectedSectionType,
  onSelectSection,
  onUpdateDoc,
}: PortfolioCanvasPreviewProps) {
  const font = FONT_PAIRINGS.find((f) => f.id === doc.theme.fontPairingId) ?? FONT_PAIRINGS[0];
  const [prefersReduced, setPrefersReduced] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    const linkId = `pf-font-${font.id}`;
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = font.googleFontsUrl;
      document.head.appendChild(link);
    }
  }, [font.googleFontsUrl, font.id]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const staticMode = simulateWeakDevice || prefersReduced || !doc.hero3D.enabled;
  const { bg, surface, ink, muted, accent, accentInk } = doc.theme.palette;
  const frameWidth =
    viewport === 'mobile' ? 'max-w-[390px]' : viewport === 'tablet' ? 'max-w-[768px]' : 'w-full';

  const padY =
    doc.theme.spacingDensity === 'airy'
      ? 'py-16'
      : doc.theme.spacingDensity === 'compact'
        ? 'py-8'
        : 'py-12';

  const selectedSec = selectedSectionType
    ? doc.sections.find((s) => s.type === selectedSectionType) ?? null
    : null;

  const updateSection = (
    type: PortfolioSectionType,
    updater: (s: PortfolioDocument['sections'][number]) => PortfolioDocument['sections'][number],
    label: string,
  ) => {
    onUpdateDoc(
      {
        ...doc,
        updatedAt: new Date().toISOString(),
        sections: doc.sections.map((s) => (s.type === type ? updater(s) : s)),
      },
      label,
    );
  };

  const handleHeroPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode) return;
    if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') {
      return;
    }
    const hero = doc.sections.find((s) => s.type === 'hero');
    if (!hero) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: hero.override.x,
      origY: hero.override.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !editMode) return;
    const dx = Math.max(-140, Math.min(140, Math.round(dragRef.current.origX + (e.clientX - dragRef.current.startX))));
    const dy = Math.max(-80, Math.min(80, Math.round(dragRef.current.origY + (e.clientY - dragRef.current.startY))));
    updateSection(
      'hero',
      (s) => ({ ...s, override: { ...s.override, x: dx, y: dy } }),
      'Moved hero block',
    );
  };

  const handleHeroPointerUp = () => {
    dragRef.current = null;
  };

  const hero = doc.sections.find((s) => s.type === 'hero');
  const about = doc.sections.find((s) => s.type === 'about');
  const projectsSec = doc.sections.find((s) => s.type === 'projects');
  const skillsSec = doc.sections.find((s) => s.type === 'skills');
  const expSec = doc.sections.find((s) => s.type === 'experience');
  const contactSec = doc.sections.find((s) => s.type === 'contact');

  const sectionBorder = (type: PortfolioSectionType) =>
    editMode && selectedSectionType === type
      ? 'ring-2 ring-[#2563EB] ring-offset-2'
      : editMode
        ? 'hover:ring-1 hover:ring-[#2563EB]/60 cursor-pointer'
        : '';

  return (
    <div className="flex flex-col gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE1E8] bg-white px-3 py-2">
        <div className="flex items-center gap-1" role="group" aria-label="Viewport size">
          {(
            [
              { id: 'desktop', icon: Monitor, label: 'Desktop' },
              { id: 'tablet', icon: Tablet, label: 'Tablet' },
              { id: 'mobile', icon: Smartphone, label: 'Mobile' },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onViewportChange(item.id)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewport === item.id
                    ? 'bg-[#111318] text-white'
                    : 'text-[#475467] hover:bg-[#F2F4F7]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onEditModeChange(!editMode)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              editMode
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-[#DCE1E8] bg-white text-[#344054] hover:bg-[#F8F9FB]'
            }`}
          >
            <Move className="h-3.5 w-3.5" />
            {editMode ? 'Editing canvas' : 'Edit on canvas'}
          </button>

          <button
            type="button"
            onClick={() => onSimulateWeakDeviceChange(!simulateWeakDevice)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              simulateWeakDevice
                ? 'border-[#B45309] bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#DCE1E8] bg-white text-[#344054] hover:bg-[#F8F9FB]'
            }`}
            title="Preview static lightweight fallback used on low-power devices"
          >
            <Zap className="h-3.5 w-3.5" />
            {simulateWeakDevice ? 'Fallback active' : 'Weak-device preview'}
          </button>
        </div>
      </div>

      {/* Direct on-canvas inspector strip when a section is selected */}
      {editMode && selectedSec && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E3A8A]">
          <span className="font-semibold uppercase tracking-wide">
            Editing: {selectedSec.type}
          </span>
          <div className="flex items-center gap-1">
            {(['left', 'center', 'right'] as const).map((align) => {
              const Icon = align === 'left' ? AlignLeft : align === 'center' ? AlignCenter : AlignRight;
              return (
                <button
                  key={align}
                  type="button"
                  aria-label={`Align ${align}`}
                  onClick={() =>
                    updateSection(
                      selectedSec.type,
                      (s) => ({ ...s, override: { ...s.override, textAlign: align } }),
                      `Aligned ${selectedSec.type} ${align}`,
                    )
                  }
                  className={`rounded p-1 ${
                    selectedSec.override.textAlign === align ? 'bg-[#1D4ED8] text-white' : 'hover:bg-white/70'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-1.5">
            <span>Scale</span>
            <input
              type="range"
              min={0.8}
              max={1.35}
              step={0.05}
              value={selectedSec.override.scale}
              onChange={(e) =>
                updateSection(
                  selectedSec.type,
                  (s) => ({ ...s, override: { ...s.override, scale: Number(e.target.value) } }),
                  `Resized ${selectedSec.type}`,
                )
              }
              className="w-20"
            />
            <span className="tabular-nums">{selectedSec.override.scale.toFixed(2)}×</span>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Width</span>
            <input
              type="range"
              min={65}
              max={100}
              step={5}
              value={selectedSec.override.widthPct}
              onChange={(e) =>
                updateSection(
                  selectedSec.type,
                  (s) => ({ ...s, override: { ...s.override, widthPct: Number(e.target.value) } }),
                  `Adjusted ${selectedSec.type} width`,
                )
              }
              className="w-20"
            />
            <span className="tabular-nums">{selectedSec.override.widthPct}%</span>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Accent</span>
            <input
              type="color"
              value={accent}
              onChange={(e) =>
                onUpdateDoc(
                  {
                    ...doc,
                    theme: {
                      ...doc.theme,
                      palette: { ...doc.theme.palette, accent: e.target.value },
                    },
                  },
                  'Updated accent color',
                )
              }
              className="h-5 w-6 cursor-pointer rounded border border-black/15"
            />
          </label>

          {selectedSec.type !== 'hero' && (
            <button
              type="button"
              onClick={() =>
                updateSection(
                  selectedSec.type,
                  (s) => ({ ...s, visible: !s.visible }),
                  `${selectedSec.visible ? 'Hid' : 'Showed'} ${selectedSec.type}`,
                )
              }
              className="ml-auto inline-flex items-center gap-1 rounded bg-white px-2 py-1 font-medium text-[#1E3A8A] shadow-xs"
            >
              {selectedSec.visible ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              {selectedSec.visible ? 'Hide section' : 'Show section'}
            </button>
          )}
        </div>
      )}

      {/* Responsive Frame */}
      <div className="flex justify-center overflow-x-auto rounded-xl border border-[#DCE1E8] bg-[#E8ECF2] p-4">
        <article
          className={`${frameWidth} overflow-hidden rounded-lg border border-black/10 shadow-sm transition-all duration-200`}
          style={{
            backgroundColor: bg,
            color: ink,
            fontFamily: `"${font.body}", system-ui, sans-serif`,
          }}
        >
          {/* Preview Header */}
          <header className="flex items-center justify-between border-b border-black/10 px-6 py-4">
            <span className="text-sm font-semibold tracking-tight">{doc.brandName}</span>
            <div className="flex items-center gap-4 text-xs" style={{ color: muted }}>
              {about?.visible && <span>About</span>}
              {projectsSec?.visible && <span>Projects</span>}
              {contactSec?.visible && (
                <span
                  className="px-2.5 py-1 font-medium"
                  style={{
                    backgroundColor: accent,
                    color: accentInk,
                    borderRadius: `${doc.theme.radiusPx}px`,
                  }}
                >
                  Contact
                </span>
              )}
            </div>
          </header>

          <div className="space-y-2 px-6">
            {/* Hero */}
            {hero && hero.visible && (
              <section
                onClick={() => editMode && onSelectSection('hero')}
                className={`relative ${padY} ${sectionBorder('hero')} ${
                  doc.hero3D.placement === 'behind_name'
                    ? 'flex min-h-[340px] flex-col justify-center'
                    : viewport === 'mobile'
                      ? 'flex flex-col gap-8'
                      : 'grid items-center gap-8 md:grid-cols-2'
                }`}
              >
                {doc.hero3D.placement === 'behind_name' && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <HeroSculptureVisual doc={doc} staticMode={staticMode} />
                  </div>
                )}

                {doc.hero3D.placement === 'left' && viewport !== 'mobile' && (
                  <HeroSculptureVisual doc={doc} staticMode={staticMode} />
                )}

                <div
                  onPointerDown={handleHeroPointerDown}
                  onPointerMove={handleHeroPointerMove}
                  onPointerUp={handleHeroPointerUp}
                  className={`relative z-10 space-y-4 ${editMode ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  style={{
                    transform: `translate(${hero.override.x}px, ${hero.override.y}px) scale(${hero.override.scale})`,
                    transformOrigin: 'top left',
                    width: `${hero.override.widthPct}%`,
                    textAlign: hero.override.textAlign,
                  }}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: accent }}>
                    {doc.seo.jobTitle}
                  </p>
                  {editMode && selectedSectionType === 'hero' ? (
                    <textarea
                      aria-label="Edit hero headline"
                      value={hero.heading}
                      rows={2}
                      onChange={(e) =>
                        updateSection('hero', (s) => ({ ...s, heading: e.target.value }), 'Edited hero headline')
                      }
                      className="w-full resize-none rounded border border-[#2563EB] bg-transparent p-1 font-semibold leading-tight focus:outline-none"
                      style={{
                        fontFamily: `"${font.heading}", system-ui, sans-serif`,
                        fontSize: `${(viewport === 'mobile' ? 1.85 : 2.5) * doc.theme.headingScale}rem`,
                      }}
                    />
                  ) : (
                    <h1
                      className="font-semibold leading-[1.08] tracking-tight"
                      style={{
                        fontFamily: `"${font.heading}", system-ui, sans-serif`,
                        fontSize: `${(viewport === 'mobile' ? 1.85 : 2.5) * doc.theme.headingScale}rem`,
                      }}
                    >
                      {hero.heading}
                    </h1>
                  )}
                  <p className="text-sm leading-relaxed" style={{ color: muted }}>
                    {hero.subheading}
                  </p>
                  <div
                    className={`flex flex-wrap gap-2 pt-1 ${
                      hero.override.textAlign === 'center'
                        ? 'justify-center'
                        : hero.override.textAlign === 'right'
                          ? 'justify-end'
                          : 'justify-start'
                    }`}
                  >
                    <span
                      className="px-4 py-2 text-xs font-semibold"
                      style={{
                        backgroundColor: accent,
                        color: accentInk,
                        borderRadius: `${doc.theme.radiusPx}px`,
                      }}
                    >
                      {hero.ctaLabel || 'View work'}
                    </span>
                    <span
                      className="border border-current/25 px-4 py-2 text-xs font-semibold"
                      style={{ borderRadius: `${doc.theme.radiusPx}px` }}
                    >
                      {hero.secondaryCtaLabel || 'Contact'}
                    </span>
                  </div>
                </div>

                {(doc.hero3D.placement === 'right' || (doc.hero3D.placement === 'left' && viewport === 'mobile')) && (
                  <HeroSculptureVisual doc={doc} staticMode={staticMode} />
                )}
              </section>
            )}

            {/* About */}
            {about && about.visible && (
              <section
                onClick={() => editMode && onSelectSection('about')}
                className={`border-t border-black/10 ${padY} ${sectionBorder('about')}`}
                style={{ width: `${about.override.widthPct}%`, textAlign: about.override.textAlign }}
              >
                <h2
                  className="mb-3 text-xl font-semibold tracking-tight"
                  style={{ fontFamily: `"${font.heading}", system-ui, sans-serif` }}
                >
                  {about.heading}
                </h2>
                {editMode && selectedSectionType === 'about' ? (
                  <textarea
                    aria-label="Edit about section"
                    value={about.body ?? ''}
                    rows={3}
                    onChange={(e) =>
                      updateSection('about', (s) => ({ ...s, body: e.target.value }), 'Edited about copy')
                    }
                    className="w-full rounded border border-[#2563EB] bg-transparent p-1.5 text-sm leading-relaxed focus:outline-none"
                    style={{ color: muted }}
                  />
                ) : (
                  <p className="max-w-2xl text-sm leading-relaxed" style={{ color: muted }}>
                    {about.body}
                  </p>
                )}
              </section>
            )}

            {/* Projects */}
            {projectsSec && projectsSec.visible && (
              <section
                onClick={() => editMode && onSelectSection('projects')}
                className={`border-t border-black/10 ${padY} ${sectionBorder('projects')}`}
              >
                <h2
                  className="mb-5 text-xl font-semibold tracking-tight"
                  style={{ fontFamily: `"${font.heading}", system-ui, sans-serif` }}
                >
                  {projectsSec.heading}
                </h2>
                <div className={`grid gap-4 ${viewport === 'mobile' ? 'grid-cols-1' : 'sm:grid-cols-3'}`}>
                  {doc.projects.map((p) => {
                    const asset = doc.assets.find((a) => a.id === p.assetId) ?? doc.assets[0];
                    return (
                      <div
                        key={p.id}
                        className="overflow-hidden border border-black/10"
                        style={{ backgroundColor: surface, borderRadius: `${doc.theme.radiusPx}px` }}
                      >
                        {asset && (
                          <img
                            src={asset.url}
                            alt={asset.alt}
                            className="h-28 w-full object-cover"
                            loading="lazy"
                          />
                        )}
                        <div className="space-y-1.5 p-3.5">
                          <div className="flex items-center justify-between text-[11px]" style={{ color: muted }}>
                            <span>{p.role}</span>
                            <span className="tabular-nums">{p.year}</span>
                          </div>
                          <h3 className="text-sm font-semibold">{p.title}</h3>
                          <p className="text-xs leading-relaxed" style={{ color: muted }}>
                            {p.summary}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Skills */}
            {skillsSec && skillsSec.visible && (
              <section
                onClick={() => editMode && onSelectSection('skills')}
                className={`border-t border-black/10 ${padY} ${sectionBorder('skills')}`}
              >
                <h2
                  className="mb-4 text-xl font-semibold tracking-tight"
                  style={{ fontFamily: `"${font.heading}", system-ui, sans-serif` }}
                >
                  {skillsSec.heading}
                </h2>
                <div className={`grid gap-4 ${viewport === 'mobile' ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
                  {doc.skills.map((g) => (
                    <div
                      key={g.id}
                      className="border border-black/10 p-4"
                      style={{ backgroundColor: surface, borderRadius: `${doc.theme.radiusPx}px` }}
                    >
                      <h3 className="mb-2 text-sm font-semibold">{g.category}</h3>
                      <p className="text-xs leading-relaxed" style={{ color: muted }}>
                        {g.items.join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Experience */}
            {expSec && expSec.visible && (
              <section
                onClick={() => editMode && onSelectSection('experience')}
                className={`border-t border-black/10 ${padY} ${sectionBorder('experience')}`}
              >
                <h2
                  className="mb-4 text-xl font-semibold tracking-tight"
                  style={{ fontFamily: `"${font.heading}", system-ui, sans-serif` }}
                >
                  {expSec.heading}
                </h2>
                <div className="divide-y divide-black/10 border-y border-black/10">
                  {doc.experience.map((e) => (
                    <div key={e.id} className="grid gap-1 py-3.5 sm:grid-cols-[140px_1fr]">
                      <span className="text-xs tabular-nums" style={{ color: muted }}>
                        {e.period}
                      </span>
                      <div>
                        <h3 className="text-sm font-semibold">
                          {e.role} · {e.company}
                        </h3>
                        <p className="text-xs leading-relaxed" style={{ color: muted }}>
                          {e.summary}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Contact */}
            {contactSec && contactSec.visible && (
              <section
                onClick={() => editMode && onSelectSection('contact')}
                className={`border-t border-black/10 ${padY} ${sectionBorder('contact')}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="max-w-md space-y-1.5">
                    <h2
                      className="text-xl font-semibold tracking-tight"
                      style={{ fontFamily: `"${font.heading}", system-ui, sans-serif` }}
                    >
                      {contactSec.heading}
                    </h2>
                    <p className="text-xs leading-relaxed" style={{ color: muted }}>
                      {contactSec.body}
                    </p>
                  </div>
                  <span
                    className="px-4 py-2 text-xs font-semibold"
                    style={{
                      backgroundColor: accent,
                      color: accentInk,
                      borderRadius: `${doc.theme.radiusPx}px`,
                    }}
                  >
                    {contactSec.ctaLabel || 'Send inquiry'}
                  </span>
                </div>
              </section>
            )}
          </div>

          <footer className="mt-4 border-t border-black/10 px-6 py-4 text-[11px]" style={{ color: muted }}>
            <p>
              © {new Date().getFullYear()} {doc.brandName} · Fonts: {font.heading} / {font.body} (Google Fonts)
            </p>
            {doc.assets[0] && (
              <p className="mt-0.5 truncate">Credit: {doc.assets[0].attributionText}</p>
            )}
          </footer>
        </article>
      </div>
    </div>
  );
}
