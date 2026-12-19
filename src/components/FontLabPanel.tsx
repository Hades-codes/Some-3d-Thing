import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  FONT_PAIRINGS,
  TYPOGRAPHY_PRESETS,
  evaluateReadability,
} from '../shared/fontLab.ts';

interface FontLabPanelProps {
  initialPairingId?: string;
}

const COLOR_SWATCHES = [
  { label: 'Ink on White', fg: '#111318', bg: '#FFFFFF' },
  { label: 'Stone on Cream', fg: '#2C241E', bg: '#F7F3ED' },
  { label: 'Ivory on Obsidian', fg: '#F4F6FA', bg: '#11151E' },
  { label: 'Navy on Ice', fg: '#13294B', bg: '#EEF4FC' },
  { label: 'Low Contrast Test', fg: '#8B95A5', bg: '#ECEEF1' },
];

export function FontLabPanel({ initialPairingId }: FontLabPanelProps) {
  const [selectedId, setSelectedId] = useState(initialPairingId || FONT_PAIRINGS[0].id);
  const [moodFilter, setMoodFilter] = useState('all');
  const [presetId, setPresetId] = useState(TYPOGRAPHY_PRESETS[0].id);
  const [headlineText, setHeadlineText] = useState('Objects built to be held, rotated, and studied.');
  const [bodyText, setBodyText] = useState(
    'Free-license Google Fonts paired by emotional tone, checked live for contrast ratio, comfortable reading scale, and vertical rhythm before you publish.',
  );
  const [fgHex, setFgHex] = useState('#111318');
  const [bgHex, setBgHex] = useState('#FFFFFF');
  const [customBodyPx, setCustomBodyPx] = useState(TYPOGRAPHY_PRESETS[0].bodyPx);
  const [customLineHeight, setCustomLineHeight] = useState(TYPOGRAPHY_PRESETS[0].lineHeight);

  useEffect(() => {
    if (initialPairingId && FONT_PAIRINGS.some((p) => p.id === initialPairingId)) {
      setSelectedId(initialPairingId);
    }
  }, [initialPairingId]);

  const activePairing =
    FONT_PAIRINGS.find((p) => p.id === selectedId) ?? FONT_PAIRINGS[0];
  const activePreset =
    TYPOGRAPHY_PRESETS.find((p) => p.id === presetId) ?? TYPOGRAPHY_PRESETS[0];

  // Dynamically load selected Google Fonts pairing
  useEffect(() => {
    const id = `gf-pair-${activePairing.id}`;
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = activePairing.googleFontsUrl;
    document.head.appendChild(link);
  }, [activePairing]);

  const allMoods = useMemo(
    () => ['all', ...Array.from(new Set(FONT_PAIRINGS.flatMap((p) => p.moods))).sort()],
    [],
  );

  const visiblePairings = useMemo(
    () =>
      moodFilter === 'all'
        ? FONT_PAIRINGS
        : FONT_PAIRINGS.filter((p) => p.moods.includes(moodFilter)),
    [moodFilter],
  );

  const checks = useMemo(
    () =>
      evaluateReadability({
        fgHex,
        bgHex,
        bodyPx: customBodyPx,
        lineHeight: customLineHeight,
        headingPx: activePreset.headingPx,
        bodyText,
      }),
    [activePreset.headingPx, bgHex, bodyText, customBodyPx, customLineHeight, fgHex],
  );

  const handleSelectPreset = (id: (typeof TYPOGRAPHY_PRESETS)[number]['id']) => {
    setPresetId(id);
    const next = TYPOGRAPHY_PRESETS.find((p) => p.id === id);
    if (next) {
      setCustomBodyPx(next.bodyPx);
      setCustomLineHeight(next.lineHeight);
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[360px_1fr]">
      {/* Left: Pairing Picker */}
      <div className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] bg-white p-5">
        <div>
          <h1 className="font-display text-xl font-semibold tracking-tight text-[#111318]">
            Font Lab
          </h1>
          <p className="mt-1 text-xs text-[#667085]">
            Free-license Google Fonts only. Filter pairings by mood and verify WCAG readability live.
          </p>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
          <span>Filter by mood</span>
          <select
            value={moodFilter}
            onChange={(e) => setMoodFilter(e.target.value)}
            className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2.5 py-2 text-xs text-[#111318]"
          >
            {allMoods.map((m) => (
              <option key={m} value={m}>
                {m === 'all' ? 'All moods' : m}
              </option>
            ))}
          </select>
        </label>

        <div className="flex max-h-[460px] flex-col gap-2 overflow-y-auto pr-1">
          {visiblePairings.map((p) => {
            const active = p.id === activePairing.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  active ? 'border-[#111318] bg-[#F8F9FB]' : 'border-[#E4E7EC] bg-white hover:border-[#CFD5DF]'
                }`}
              >
                <p className="font-display text-sm font-semibold text-[#111318]">{p.name}</p>
                <p className="mt-0.5 font-mono text-[10.5px] text-[#667085]">
                  {p.heading} / {p.body} / {p.accent}
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#475467]">{p.reason}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Live Preview + Presets + Readability Checks */}
      <div className="flex min-w-0 flex-col gap-5">
        {/* Live Specimen Canvas */}
        <div
          className="rounded-xl border border-[#E4E7EC] p-7 transition-colors sm:p-9"
          style={{ backgroundColor: bgHex, color: fgHex }}
        >
          <p
            className="mb-3 text-[11px] font-medium uppercase tracking-widest opacity-75"
            style={{ fontFamily: `"${activePairing.accent}", monospace` }}
          >
            {activePairing.name} · {activePairing.moods.join(' / ')}
          </p>
          <h2
            className="max-w-2xl leading-[1.08]"
            style={{
              fontFamily: `"${activePairing.heading}", serif`,
              fontSize: `${activePreset.headingPx}px`,
              fontWeight: activePreset.headingWeight,
              letterSpacing: `${activePreset.letterSpacingEm}em`,
            }}
          >
            {headlineText || 'Type your headline'}
          </h2>
          <p
            className="mt-5 max-w-[65ch] opacity-90"
            style={{
              fontFamily: `"${activePairing.body}", sans-serif`,
              fontSize: `${customBodyPx}px`,
              lineHeight: customLineHeight,
              fontWeight: activePairing.bodyWeight,
            }}
          >
            {bodyText || 'Type your body copy to evaluate legibility and rhythm.'}
          </p>
        </div>

        {/* Editable Copy + Presets + Colors */}
        <div className="grid gap-5 rounded-xl border border-[#E4E7EC] bg-white p-5 xl:grid-cols-2">
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
              <span>Your headline text</span>
              <input
                type="text"
                value={headlineText}
                onChange={(e) => setHeadlineText(e.target.value)}
                className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
              <span>Your body copy</span>
              <textarea
                rows={3}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318]"
              />
            </label>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#475467]">
                Size / weight / line-height preset
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F2F4F7] p-1 sm:grid-cols-4">
                {TYPOGRAPHY_PRESETS.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => handleSelectPreset(pr.id)}
                    className={`rounded-md py-1.5 text-[11px] font-medium transition-colors ${
                      presetId === pr.id ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
                    }`}
                  >
                    {pr.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span className="flex justify-between">
                  <span>Body size</span>
                  <span className="font-mono text-[#111318] tabular-nums">{customBodyPx}px</span>
                </span>
                <input
                  type="range"
                  min={12}
                  max={24}
                  value={customBodyPx}
                  onChange={(e) => setCustomBodyPx(Number(e.target.value))}
                  className="accent-[#111318]"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span className="flex justify-between">
                  <span>Line height</span>
                  <span className="font-mono text-[#111318] tabular-nums">{customLineHeight.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={1.2}
                  max={2.1}
                  step={0.02}
                  value={customLineHeight}
                  onChange={(e) => setCustomLineHeight(Number(e.target.value))}
                  className="accent-[#111318]"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.label}
                  type="button"
                  onClick={() => {
                    setFgHex(sw.fg);
                    setBgHex(sw.bg);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2 py-1 text-[11px] text-[#344054] hover:border-[#98A2B3]"
                >
                  <span
                    className="h-3 w-3 rounded-full border border-black/15"
                    style={{ background: `linear-gradient(135deg, ${sw.fg} 50%, ${sw.bg} 50%)` }}
                  />
                  {sw.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 border-t border-[#ECEEF2] pt-3">
              <span className="text-xs font-semibold text-[#111318]">Readability Checks</span>
              {checks.map((chk) => (
                <div
                  key={chk.id}
                  className="flex items-start gap-2 rounded-lg border border-[#ECEEF2] bg-[#F8F9FB] px-3 py-2 text-xs"
                >
                  {chk.passed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                  )}
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] font-semibold text-[#111318] tabular-nums">
                      {chk.label}
                    </p>
                    <p className="text-[11px] text-[#667085]">{chk.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
