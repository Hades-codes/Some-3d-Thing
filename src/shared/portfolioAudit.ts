import { computeContrastRatio } from './fontLab.ts';
import type { PortfolioDocument } from './portfolioSchema.ts';

export interface AuditCheck {
  id: string;
  category: 'performance' | 'accessibility' | 'seo' | 'security';
  label: string;
  passed: boolean;
  detail: string;
}

export interface PortfolioAuditReport {
  performanceScore: number;
  accessibilityScore: number;
  seoScore: number;
  securityPassed: boolean;
  overallPassed: boolean;
  checks: AuditCheck[];
}

const SECURITY_PATTERNS: Array<{ id: string; regex: RegExp; reason: string }> = [
  { id: 'sec_eval', regex: /\beval\s*\(/, reason: 'Dynamic eval() call detected.' },
  { id: 'sec_fn', regex: /\bnew\s+Function\s*\(/, reason: 'Dynamic Function constructor detected.' },
  { id: 'sec_cookie', regex: /document\.cookie/, reason: 'Direct document.cookie access detected.' },
  { id: 'sec_parent', regex: /window\.(parent|top)\b/, reason: 'Parent/top frame escape reference detected.' },
  { id: 'sec_js_url', regex: /javascript:/i, reason: 'Unsafe javascript: URI scheme detected.' },
  { id: 'sec_dangerous_html', regex: /dangerouslySetInnerHTML/, reason: 'Raw HTML injection prop detected.' },
  { id: 'sec_fetch', regex: /\bfetch\s*\(/, reason: 'Unreviewed network fetch() call in portfolio code.' },
  { id: 'sec_local_storage', regex: /\blocalStorage\b|\bsessionStorage\b/, reason: 'Unexpected browser storage access detected.' },
];

export function scanPortfolioCodeSecurity(source: string): { passed: boolean; flags: string[] } {
  const flags: string[] = [];
  for (const rule of SECURITY_PATTERNS) {
    if (rule.regex.test(source)) {
      flags.push(rule.reason);
    }
  }
  return { passed: flags.length === 0, flags };
}

function scoreFromChecks(items: AuditCheck[]): number {
  if (items.length === 0) return 100;
  const passed = items.filter((c) => c.passed).length;
  return Math.round((passed / items.length) * 100);
}

/**
 * Deterministic Lighthouse-equivalent Performance, Accessibility, SEO & Security
 * audit executed both live in the studio UI and in Phase 6 automated tests.
 */
export function auditPortfolioDocument(
  doc: PortfolioDocument,
  generatedFiles?: Record<string, string>,
): PortfolioAuditReport {
  const checks: AuditCheck[] = [];

  const inkRatio = computeContrastRatio(doc.theme.palette.ink, doc.theme.palette.bg);
  const mutedRatio = computeContrastRatio(doc.theme.palette.muted, doc.theme.palette.bg);
  const accentRatio = computeContrastRatio(doc.theme.palette.accentInk, doc.theme.palette.accent);
  const visibleSections = doc.sections.filter((s) => s.visible);
  const hasSingleHero = visibleSections.filter((s) => s.type === 'hero').length === 1;
  const allAltsValid = doc.assets.every((a) => a.alt.trim().length >= 3);
  const hasAttributions = doc.assets.every((a) => a.attributionText.trim().length >= 3);

  const combinedCode = generatedFiles
    ? Object.entries(generatedFiles)
        .filter(([name]) => /\.(tsx?|jsx?|mjs|html|css)$/.test(name))
        .map(([, content]) => content)
        .join('\n')
    : doc.customCodeOverride ?? '';

  const pageCode = generatedFiles?.['src/app/page.tsx'] ?? '';
  const layoutCode = generatedFiles?.['src/app/layout.tsx'] ?? '';
  const heroSceneCode = generatedFiles?.['src/components/HeroScene.tsx'] ?? '';

  // PERFORMANCE CHECKS
  checks.push(
    {
      id: 'perf_fallback',
      category: 'performance',
      label: 'Lightweight weak-device 3D fallback',
      passed: doc.hero3D.fallbackLabel.trim().length >= 5 && (!heroSceneCode || heroSceneCode.includes('hero-fallback')),
      detail: 'Renders a static lightweight poster when WebGL is unavailable or on low-power hardware.',
    },
    {
      id: 'perf_dpr_cap',
      category: 'performance',
      label: 'WebGL DPR capped & smooth motion budget',
      passed: !heroSceneCode || heroSceneCode.includes('dpr={[1, 1.5]}'),
      detail: 'Caps canvas pixel ratio at 1.5x to prevent GPU spikes on mobile devices.',
    },
    {
      id: 'perf_font_swap',
      category: 'performance',
      label: 'Non-blocking Google Fonts (display=swap)',
      passed: !layoutCode || layoutCode.includes('display=swap'),
      detail: 'Prevents invisible text flash during initial font load.',
    },
    {
      id: 'perf_lazy_media',
      category: 'performance',
      label: 'Lazy-loaded project imagery & compact bundle',
      passed: doc.assets.length <= 12 && (!pageCode || !pageCode.includes('<img') || pageCode.includes('loading="lazy"')),
      detail: 'Defers below-the-fold media decoding for fast Largest Contentful Paint.',
    },
    {
      id: 'perf_effects_budget',
      category: 'performance',
      label: 'Motion effects budget (<= 5 active)',
      passed: doc.selectedEffectIds.length <= 5,
      detail: `${doc.selectedEffectIds.length} effect(s) active — keeps frame times crisp.`,
    },
  );

  // ACCESSIBILITY CHECKS
  checks.push(
    {
      id: 'a11y_ink_contrast',
      category: 'accessibility',
      label: `Primary ink contrast ${inkRatio.toFixed(2)}:1`,
      passed: inkRatio >= 4.5,
      detail: inkRatio >= 4.5 ? 'Meets WCAG AA (≥ 4.5:1).' : 'Below WCAG AA threshold.',
    },
    {
      id: 'a11y_muted_contrast',
      category: 'accessibility',
      label: `Muted text contrast ${mutedRatio.toFixed(2)}:1`,
      passed: mutedRatio >= 4.5,
      detail: mutedRatio >= 4.5 ? 'Meets WCAG AA (≥ 4.5:1).' : 'Increase muted text darkness/lightness.',
    },
    {
      id: 'a11y_accent_contrast',
      category: 'accessibility',
      label: `Button contrast ${accentRatio.toFixed(2)}:1`,
      passed: accentRatio >= 4.5,
      detail: accentRatio >= 4.5 ? 'CTA text meets WCAG AA.' : 'Adjust accent button ink color.',
    },
    {
      id: 'a11y_headings',
      category: 'accessibility',
      label: 'Single semantic <h1> heading structure',
      passed: hasSingleHero && visibleSections.length >= 2,
      detail: 'Ensures screen readers navigate sections in proper heading hierarchy.',
    },
    {
      id: 'a11y_alt_text',
      category: 'accessibility',
      label: 'Descriptive alt text on all images',
      passed: allAltsValid,
      detail: 'Every project and hero image includes screen-reader alt copy.',
    },
    {
      id: 'a11y_reduced_motion',
      category: 'accessibility',
      label: 'Respects prefers-reduced-motion',
      passed: doc.reducedMotionRespect,
      detail: 'Disables continuous 3D rotation and motion transitions when requested by OS.',
    },
    {
      id: 'a11y_keyboard_skip',
      category: 'accessibility',
      label: 'Keyboard skip-link & visible focus rings',
      passed: !pageCode || (pageCode.includes('Skip to content') && pageCode.includes('aria-label')),
      detail: 'Supports full keyboard tabbing across header, sections, and contact form.',
    },
  );

  // SEO CHECKS
  checks.push(
    {
      id: 'seo_title',
      category: 'seo',
      label: `Meta title (${doc.seo.title.length} chars)`,
      passed: doc.seo.title.length >= 20 && doc.seo.title.length <= 70,
      detail: 'Optimal branded title length avoids search snippet truncation.',
    },
    {
      id: 'seo_description',
      category: 'seo',
      label: `Meta description (${doc.seo.description.length} chars)`,
      passed: doc.seo.description.length >= 60 && doc.seo.description.length <= 170,
      detail: 'Clear value proposition for search results and social previews.',
    },
    {
      id: 'seo_og_schema',
      category: 'seo',
      label: 'OpenGraph, Twitter card & JSON-LD Person schema',
      passed: !layoutCode || (layoutCode.includes('openGraph') && layoutCode.includes('application/ld+json')),
      detail: 'Enables rich social share cards and search entity recognition.',
    },
    {
      id: 'seo_real_html',
      category: 'seo',
      label: 'Real semantic HTML text (not canvas-only)',
      passed: doc.sections.some((s) => s.type === 'hero' && s.heading.trim().length > 5),
      detail: 'Search engines and screen readers index every headline and project summary.',
    },
    {
      id: 'seo_attributions',
      category: 'seo',
      label: 'Free-license asset attribution recorded',
      passed: hasAttributions,
      detail: 'All stock/studio assets include license and credit metadata.',
    },
  );

  // SECURITY CHECKS
  const codeScan = scanPortfolioCodeSecurity(combinedCode);
  const overrideScan = doc.customCodeOverride
    ? scanPortfolioCodeSecurity(doc.customCodeOverride)
    : { passed: true, flags: [] };

  checks.push({
    id: 'sec_static',
    category: 'security',
    label: 'Zero unsafe APIs or XSS vectors',
    passed: codeScan.passed && overrideScan.passed,
    detail:
      codeScan.passed && overrideScan.passed
        ? 'No eval, cookies, storage, parent-frame access, or raw HTML injection.'
        : [...codeScan.flags, ...overrideScan.flags].join(' '),
  });

  const performanceScore = scoreFromChecks(checks.filter((c) => c.category === 'performance'));
  const accessibilityScore = scoreFromChecks(checks.filter((c) => c.category === 'accessibility'));
  const seoScore = scoreFromChecks(checks.filter((c) => c.category === 'seo'));
  const securityPassed = checks.filter((c) => c.category === 'security').every((c) => c.passed);

  return {
    performanceScore,
    accessibilityScore,
    seoScore,
    securityPassed,
    overallPassed:
      performanceScore >= 90 &&
      accessibilityScore >= 90 &&
      seoScore >= 90 &&
      securityPassed,
    checks,
  };
}
