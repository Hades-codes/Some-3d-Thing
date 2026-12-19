import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { motion } from 'framer-motion';
import { Check, Copy, Search, Sparkles } from 'lucide-react';
import {
  ALL_MOOD_TAGS,
  searchEffects,
  type EffectCatalogEntry,
  type EffectCategory,
} from '../shared/effectsSearch.ts';

gsap.registerPlugin(ScrollTrigger);

interface EffectsLibraryPanelProps {
  initialQuery?: string;
  highlightedIds?: string[];
}

const CATEGORIES: Array<{ id: EffectCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'text', label: 'Text' },
  { id: 'scroll', label: 'Scroll' },
  { id: 'hover', label: 'Hover' },
  { id: 'transition', label: 'Transitions' },
  { id: '3d', label: '3D Motion' },
];

const QUICK_SEARCHES = [
  'text that types itself',
  'hacker scrambling decode',
  'luxury calm',
  'numbers counting up',
  'pinned scroll story',
  '3d letters',
];

function EffectLivePreview({
  entry,
  text,
  reducedMotion,
}: {
  entry: EffectCatalogEntry;
  text: string;
  reducedMotion: boolean;
}) {
  const sample = (text.trim() || 'Forma Studio').slice(0, 28);
  const words = sample.split(/\s+/).filter(Boolean);
  const chars = Array.from(sample);
  const ref = useRef<HTMLDivElement | null>(null);
  const [typed, setTyped] = useState(sample);
  const [counter, setCounter] = useState(94);
  const [scrambled, setScrambled] = useState(sample);
  const [hoverOffset, setHoverOffset] = useState({ x: 0, y: 0 });
  const [scrollTick, setScrollTick] = useState(0.5);

  // Typewriter loop (GSAP-paced timing)
  useEffect(() => {
    if (entry.id !== 'typewriter') return;
    if (reducedMotion) {
      setTyped(sample);
      return;
    }
    let idx = 0;
    const timer = window.setInterval(() => {
      idx = (idx + 1) % (sample.length + 6);
      setTyped(sample.slice(0, Math.min(idx, sample.length)));
    }, 110);
    return () => window.clearInterval(timer);
  }, [entry.id, reducedMotion, sample]);

  // Scramble/decode loop
  useEffect(() => {
    if (entry.id !== 'scramble-decode') return;
    if (reducedMotion) {
      setScrambled(sample);
      return;
    }
    const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&';
    let frame = 0;
    const timer = window.setInterval(() => {
      frame = (frame + 1) % (sample.length + 18);
      const locked = Math.max(0, Math.min(sample.length, frame));
      const next = sample
        .split('')
        .map((ch, i) => (ch === ' ' || i < locked ? ch : glyphs[(i * 7 + frame) % glyphs.length]))
        .join('');
      setScrambled(next);
    }, 75);
    return () => window.clearInterval(timer);
  }, [entry.id, reducedMotion, sample]);

  // Counter roll-up loop (GSAP tween)
  useEffect(() => {
    if (entry.id !== 'counter-roll-up') return;
    if (reducedMotion) {
      setCounter(1284);
      return;
    }
    const obj = { val: 0 };
    const tween = gsap.to(obj, {
      val: 1284,
      duration: 2.2,
      ease: 'power2.out',
      repeat: -1,
      repeatDelay: 0.9,
      onUpdate: () => setCounter(Math.round(obj.val)),
    });
    return () => {
      tween.kill();
    };
  }, [entry.id, reducedMotion]);

  // GSAP looping text entrances
  useEffect(() => {
    if (reducedMotion || !ref.current) return;
    if (!['split-letter-reveal', 'slide-mask', 'marquee', 'glitch'].includes(entry.id)) return;
    const ctx = gsap.context(() => {
      if (entry.id === 'split-letter-reveal') {
        gsap.fromTo(
          '.gsap-char',
          { yPercent: 95, opacity: 0 },
          { yPercent: 0, opacity: 1, stagger: 0.035, duration: 0.65, ease: 'power3.out', repeat: -1, repeatDelay: 1.2 },
        );
      } else if (entry.id === 'slide-mask') {
        gsap.fromTo(
          '.gsap-mask',
          { yPercent: 115 },
          { yPercent: 0, duration: 0.85, ease: 'power4.out', repeat: -1, repeatDelay: 1.1 },
        );
      } else if (entry.id === 'marquee') {
        gsap.fromTo(
          '.gsap-track',
          { xPercent: 0 },
          { xPercent: -50, duration: 9, ease: 'none', repeat: -1 },
        );
      } else if (entry.id === 'glitch') {
        const tl = gsap.timeline({ repeat: -1, repeatDelay: 1.4 });
        tl.to('.gsap-g1', { x: -3, duration: 0.06 })
          .to('.gsap-g2', { x: 3, duration: 0.06 }, '<')
          .to('.gsap-g1,.gsap-g2', { x: 0, duration: 0.08 })
          .to('.gsap-g1', { x: 2, y: -1, duration: 0.05 })
          .to('.gsap-g1', { x: 0, y: 0, duration: 0.06 });
      }
    }, ref);
    return () => ctx.revert();
  }, [entry.id, reducedMotion, sample]);

  // Simulated scroll progress oscillation for scroll-driven demos
  useEffect(() => {
    if (!['scroll-scrubbed-highlight', 'pinned-scroll-storytelling', 'parallax-depth'].includes(entry.id)) return;
    if (reducedMotion) {
      setScrollTick(1);
      return;
    }
    let t = 0;
    const timer = window.setInterval(() => {
      t += 0.04;
      setScrollTick((Math.sin(t) + 1) * 0.5);
    }, 50);
    return () => window.clearInterval(timer);
  }, [entry.id, reducedMotion]);

  return (
    <div
      ref={ref}
      onMouseMove={(e) => {
        if (entry.id !== 'magnetic-hover-distort' || reducedMotion) return;
        const rect = e.currentTarget.getBoundingClientRect();
        setHoverOffset({
          x: ((e.clientX - rect.left) / rect.width - 0.5) * 26,
          y: ((e.clientY - rect.top) / rect.height - 0.5) * 14,
        });
      }}
      onMouseLeave={() => setHoverOffset({ x: 0, y: 0 })}
      className="relative flex h-[112px] w-full items-center justify-center overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] px-4 text-center select-none"
    >
      {entry.id === 'typewriter' && (
        <span className="font-mono text-base font-semibold text-[#111318]">
          {typed}
          <span className="ml-0.5 inline-block h-4 w-[2px] bg-[#2563EB] align-middle" />
        </span>
      )}

      {entry.id === 'split-letter-reveal' && (
        <div className="overflow-hidden py-1 font-display text-xl font-bold tracking-tight text-[#111318]">
          {chars.map((c, i) => (
            <span key={i} className="gsap-char inline-block">
              {c === ' ' ? '\u00A0' : c}
            </span>
          ))}
        </div>
      )}

      {entry.id === 'split-word-reveal' && (
        <div className="flex flex-wrap justify-center gap-x-1.5 font-display text-lg font-semibold text-[#111318]">
          {words.map((w, i) => (
            <motion.span
              key={`${w}-${i}`}
              initial={reducedMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: i * 0.14, repeat: reducedMotion ? 0 : Infinity, repeatDelay: 1.8 }}
            >
              {w}
            </motion.span>
          ))}
        </div>
      )}

      {entry.id === 'fade-up' && (
        <motion.span
          className="font-display text-lg font-semibold text-[#111318]"
          initial={reducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, repeat: reducedMotion ? 0 : Infinity, repeatDelay: 1.3 }}
        >
          {sample}
        </motion.span>
      )}

      {entry.id === 'slide-mask' && (
        <div className="overflow-hidden border-b border-[#CBD2DC] pb-0.5">
          <span className="gsap-mask inline-block font-display text-xl font-bold text-[#111318]">
            {sample}
          </span>
        </div>
      )}

      {entry.id === 'scramble-decode' && (
        <span className="font-mono text-base font-bold tracking-wider text-[#111318]">
          {scrambled}
        </span>
      )}

      {entry.id === 'gradient-shimmer' && (
        <motion.span
          className="font-display text-xl font-bold"
          style={{
            backgroundImage: 'linear-gradient(110deg, #111318 25%, #2563EB 50%, #111318 75%)',
            backgroundSize: '220% 100%',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
          animate={reducedMotion ? {} : { backgroundPosition: ['120% 0%', '-120% 0%'] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: 'linear' }}
        >
          {sample}
        </motion.span>
      )}

      {entry.id === 'wave' && (
        <div className="font-display text-xl font-bold text-[#111318]">
          {chars.slice(0, 18).map((c, i) => (
            <motion.span
              key={i}
              className="inline-block"
              animate={reducedMotion ? {} : { y: [0, -7, 0] }}
              transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.06, ease: 'easeInOut' }}
            >
              {c === ' ' ? '\u00A0' : c}
            </motion.span>
          ))}
        </div>
      )}

      {entry.id === 'bounce' && (
        <div className="flex flex-wrap justify-center gap-x-1.5 font-display text-xl font-bold text-[#111318]">
          {words.map((w, i) => (
            <motion.span
              key={i}
              initial={reducedMotion ? false : { scale: 0.55, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 12, delay: i * 0.08, repeat: reducedMotion ? 0 : Infinity, repeatDelay: 1.6 }}
            >
              {w}
            </motion.span>
          ))}
        </div>
      )}

      {entry.id === 'blur-in' && (
        <motion.span
          className="font-display text-xl font-semibold text-[#111318]"
          initial={reducedMotion ? false : { opacity: 0.15, filter: 'blur(9px)' }}
          animate={{ opacity: 1, filter: 'blur(0px)' }}
          transition={{ duration: 1.0, repeat: reducedMotion ? 0 : Infinity, repeatDelay: 1.2 }}
        >
          {sample}
        </motion.span>
      )}

      {entry.id === 'marquee' && (
        <div className="w-full overflow-hidden whitespace-nowrap">
          <div className="gsap-track inline-flex gap-6 font-display text-lg font-bold uppercase tracking-wide text-[#111318]">
            <span>{sample} ·</span>
            <span>{sample} ·</span>
            <span>{sample} ·</span>
            <span>{sample} ·</span>
          </div>
        </div>
      )}

      {entry.id === 'scroll-scrubbed-highlight' && (
        <p className="font-display text-base font-semibold leading-snug">
          {words.map((w, i) => {
            const lit = scrollTick >= i / Math.max(1, words.length);
            return (
              <span
                key={i}
                className={`mr-1.5 inline-block transition-colors duration-150 ${
                  lit ? 'text-[#111318]' : 'text-[#C2C9D4]'
                }`}
              >
                {w}
              </span>
            );
          })}
        </p>
      )}

      {entry.id === 'pinned-scroll-storytelling' && (
        <div className="flex w-full items-center justify-between gap-3 px-2 text-left">
          <div>
            <p className="font-mono text-[10px] uppercase text-[#2563EB]">
              Chapter {scrollTick < 0.33 ? '01' : scrollTick < 0.66 ? '02' : '03'}
            </p>
            <p className="font-display text-sm font-bold text-[#111318]">{sample}</p>
          </div>
          <div className="h-14 w-1.5 overflow-hidden rounded-full bg-[#DCE1E8]">
            <div
              className="w-full bg-[#111318] transition-all duration-100"
              style={{ height: `${Math.round(scrollTick * 100)}%` }}
            />
          </div>
        </div>
      )}

      {entry.id === 'magnetic-hover-distort' && (
        <motion.span
          animate={reducedMotion ? { x: 0, y: 0, skewX: 0 } : { x: hoverOffset.x, y: hoverOffset.y, skewX: hoverOffset.x * 0.25 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="cursor-pointer rounded-lg border border-[#111318] bg-[#111318] px-4 py-1.5 font-display text-sm font-semibold text-white"
        >
          {sample}
        </motion.span>
      )}

      {entry.id === '3d-extruded-text' && (
        <span
          className="font-display text-2xl font-extrabold tracking-tight text-[#2563EB]"
          style={
            reducedMotion
              ? { textShadow: '0 2px 6px rgba(17,19,24,0.16)' }
              : {
                  transform: 'perspective(500px) rotateX(18deg) rotateY(-14deg)',
                  textShadow:
                    '1px 1px 0 #1E40AF, 2px 2px 0 #1E40AF, 3px 3px 0 #1D4ED8, 4px 4px 0 #1E3A8A, 5px 5px 0 #1E3A8A',
                }
          }
        >
          {sample}
        </span>
      )}

      {entry.id === 'glitch' && (
        <div className="relative font-display text-xl font-extrabold text-[#111318]">
          <span className="relative z-10">{sample}</span>
          {!reducedMotion && (
            <>
              <span aria-hidden="true" className="gsap-g1 pointer-events-none absolute inset-0 text-[#06B6D4] opacity-70">
                {sample}
              </span>
              <span aria-hidden="true" className="gsap-g2 pointer-events-none absolute inset-0 text-[#E11D48] opacity-70">
                {sample}
              </span>
            </>
          )}
        </div>
      )}

      {entry.id === 'counter-roll-up' && (
        <div className="flex flex-col items-center">
          <span className="font-mono text-3xl font-bold text-[#111318] tabular-nums">
            {counter.toLocaleString()}
          </span>
          <span className="text-[10px] text-[#667085]">{sample}</span>
        </div>
      )}

      {entry.id === 'parallax-depth' && (
        <div className="relative flex h-full w-full items-center justify-center">
          <span
            className="absolute text-3xl font-extrabold text-[#E2E7EE]"
            style={{ transform: `translateY(${(scrollTick - 0.5) * 28}px)` }}
          >
            DEPTH
          </span>
          <span
            className="relative font-display text-base font-bold text-[#111318]"
            style={{ transform: `translateY(${(0.5 - scrollTick) * 18}px)` }}
          >
            {sample}
          </span>
        </div>
      )}

      {entry.id === 'clip-curtain-wipe' && (
        <motion.div
          className="rounded-md bg-[#111318] px-4 py-2 font-display text-sm font-semibold text-white"
          initial={reducedMotion ? false : { clipPath: 'inset(0 100% 0 0)' }}
          animate={{ clipPath: 'inset(0 0% 0 0)' }}
          transition={{ duration: 0.9, ease: 'easeInOut', repeat: reducedMotion ? 0 : Infinity, repeatDelay: 1.1 }}
        >
          {sample}
        </motion.div>
      )}

      {entry.id === 'orbital-3d-float' && (
        <motion.div
          className="rounded-lg border border-[#DCE1E8] bg-white px-4 py-2 font-display text-sm font-semibold text-[#111318] shadow-sm"
          animate={reducedMotion ? {} : { y: [-6, 6, -6], rotateZ: [-2, 2, -2] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
        >
          {sample}
        </motion.div>
      )}
    </div>
  );
}

export function EffectsLibraryPanel({
  initialQuery = '',
  highlightedIds = [],
}: EffectsLibraryPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<EffectCategory | 'all'>('all');
  const [customText, setCustomText] = useState('Forma Studio');
  const [forceReduced, setForceReduced] = useState(false);
  const [systemReduced, setSystemReduced] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setSystemReduced(mq.matches);
    const onChange = (ev: MediaQueryListEvent) => setSystemReduced(ev.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const reducedMotion = systemReduced || forceReduced;

  const results = useMemo(() => {
    const matched = searchEffects(query, { category });
    if (highlightedIds.length === 0 || query.trim()) return matched;
    const set = new Set(highlightedIds);
    return [
      ...matched.filter((e) => set.has(e.id)),
      ...matched.filter((e) => !set.has(e.id)),
    ];
  }, [category, highlightedIds, query]);

  const handleCopy = async (entry: EffectCatalogEntry) => {
    try {
      await navigator.clipboard.writeText(entry.snippet);
      setCopiedId(entry.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard denials
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Controls */}
      <div className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-[#111318]">
              Effects Library
            </h1>
            <p className="mt-1 text-xs text-[#667085]">
              Search by name, mood (<span className="font-medium">calm, techy, luxury</span>), or plain description (<span className="font-medium">&ldquo;text that types itself&rdquo;</span>). Powered by GSAP &amp; Framer Motion.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-[#475467]">
            <input
              type="checkbox"
              checked={reducedMotion}
              onChange={(e) => setForceReduced(e.target.checked)}
              className="accent-[#111318]"
            />
            Reduced-motion fallback
          </label>
        </div>

        <div className="grid gap-3 md:grid-cols-[1.3fr_1fr]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#98A2B3]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='Search: "text that types itself", "luxury", "glitch"...'
              aria-label="Search effects"
              className="w-full rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] py-2 pl-9 pr-3 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
            />
          </div>

          <input
            type="text"
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            placeholder="Apply to my text..."
            aria-label="Apply custom text to previews"
            className="w-full rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F2F4F7] p-0.5">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  category === c.id ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] text-[#667085] tabular-nums">
            {results.length} matching {results.length === 1 ? 'effect' : 'effects'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#667085]">Try:</span>
          {QUICK_SEARCHES.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setQuery(q)}
              className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2 py-0.5 text-[11px] text-[#344054] hover:border-[#98A2B3] hover:text-[#111318]"
            >
              {q}
            </button>
          ))}
          <span className="mx-1 text-[#CFD5DF]">|</span>
          {ALL_MOOD_TAGS.slice(0, 6).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setQuery(m)}
              className="text-[11px] font-medium text-[#2563EB] hover:underline"
            >
              #{m}
            </button>
          ))}
        </div>
      </div>

      {/* Effect Cards Grid */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {results.map((entry) => {
          const isMatched = highlightedIds.includes(entry.id);
          return (
            <article
              key={entry.id}
              className={`flex flex-col gap-3 rounded-xl border bg-white p-4 ${
                isMatched ? 'border-[#2563EB]' : 'border-[#E4E7EC]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-display text-sm font-semibold text-[#111318] truncate">
                      {entry.name}
                    </h2>
                    {isMatched && <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" />}
                  </div>
                  <p className="mt-0.5 font-mono text-[10.5px] text-[#667085]">
                    {entry.engine} · {entry.intensity} · cost {entry.performanceCost}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(entry)}
                  aria-label={`Copy ${entry.name} snippet`}
                  className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F8F9FB]"
                >
                  {copiedId === entry.id ? <Check className="h-3 w-3 text-[#16A34A]" /> : <Copy className="h-3 w-3" />}
                  {copiedId === entry.id ? 'Copied' : 'Code'}
                </button>
              </div>

              <EffectLivePreview entry={entry} text={customText} reducedMotion={reducedMotion} />

              <p className="text-xs leading-relaxed text-[#344054]">{entry.description}</p>

              <div className="grid gap-1.5 border-t border-[#ECEEF2] pt-2.5 text-[11px] leading-relaxed">
                <p className="text-[#475467]">
                  <strong className="text-[#111318]">Use when:</strong> {entry.whenToUse}
                </p>
                <p className="text-[#475467]">
                  <strong className="text-[#111318]">Avoid:</strong> {entry.whenToAvoid}
                </p>
                <p className="font-mono text-[10.5px] text-[#667085]">
                  Moods: {entry.moodTags.join(' · ')}
                </p>
              </div>
            </article>
          );
        })}
      </div>

      {results.length === 0 && (
        <div className="rounded-xl border border-[#E4E7EC] bg-white p-8 text-center text-xs text-[#667085]">
          No effects matched &ldquo;{query}&rdquo;. Try searching for &ldquo;calm&rdquo;, &ldquo;typewriter&rdquo;, or &ldquo;scroll&rdquo;.
        </div>
      )}
    </div>
  );
}
