export type DetectedLanguage =
  | 'svg'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'html'
  | 'css'
  | 'json'
  | 'glsl'
  | 'rust'
  | 'text';

export type CodeTo3DProviderId = 'gemini' | 'groq' | 'openrouter' | 'ollama' | 'webllm';

export type SvgMaterialFinish = 'matte' | 'glossy' | 'metal' | 'glass';

export interface SvgExtrudeSettings {
  depth: number; // 0.05 - 1.5
  bevelEnabled: boolean;
  bevelThickness: number; // 0 - 0.25
  bevelSize: number; // 0 - 0.2
  bevelSegments: number; // 1 - 6
  colorHex: string;
  finish: SvgMaterialFinish;
  animation: 'none' | 'rotate' | 'float' | 'mouse_reactive' | 'scroll_driven';
  scrollProgress: number; // 0..1
}

export const DEFAULT_SVG_EXTRUDE_SETTINGS: SvgExtrudeSettings = {
  depth: 0.36,
  bevelEnabled: true,
  bevelThickness: 0.06,
  bevelSize: 0.04,
  bevelSegments: 3,
  colorHex: '#2563EB',
  finish: 'glossy',
  animation: 'rotate',
  scrollProgress: 0.35,
};

export interface SvgExactnessReport {
  isSvg: boolean;
  isRawPath: boolean;
  pathCount: number;
  shapeTagCount: number;
  commandCount: number;
  commandsByType: Record<string, number>;
  viewBox: { x: number; y: number; width: number; height: number } | null;
  warnings: string[];
  sanitizedSvg: string;
}

const RAW_PATH_RE = /^\s*[Mm]\s*[-+]?(?:\d+\.?\d*|\.\d+)[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)(?:[\s,A-Za-z0-9.+-])*\s*$/;

/**
 * Strips any active script tags or inline event handlers from pasted SVG markup
 * before passing it to Three.js SVGLoader.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

/**
 * Returns true if the user input is either an `<svg>` document or a raw SVG path `d` string.
 */
export function isExactSvgInput(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;
  if (/<svg[\s>]/i.test(trimmed) && /<\/svg>/i.test(trimmed)) return true;
  if (/^<(path|rect|circle|ellipse|polygon|polyline)\b[^>]*\/?>$/i.test(trimmed)) return true;
  if (RAW_PATH_RE.test(trimmed) && /[MLHVCSQTAZmlhvcsqtaz]/.test(trimmed)) {
    const commandHits = trimmed.match(/[MLHVCSQTAZmlhvcsqtaz]/g) ?? [];
    return commandHits.length >= 2 && !/[;{}()=]/.test(trimmed);
  }
  return false;
}

/**
 * Normalizes `<svg>`, single SVG shape elements, or bare path `d` strings into a canonical
 * SVG string ready for Three.js `SVGLoader`.
 */
export function normalizeSvgInput(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return '';
  if (/<svg[\s>]/i.test(trimmed)) {
    return sanitizeSvgMarkup(trimmed);
  }
  if (/^<(path|rect|circle|ellipse|polygon|polyline)\b/i.test(trimmed)) {
    return sanitizeSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${trimmed}</svg>`,
    );
  }
  if (isExactSvgInput(trimmed)) {
    const safeD = trimmed.replace(/"/g, '');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><path d="${safeD}" fill="#2563EB" /></svg>`;
  }
  return sanitizeSvgMarkup(trimmed);
}

/**
 * Inspects exact SVG command structure and counts paths/primitives deterministically.
 */
export function inspectSvgExactness(code: string): SvgExactnessReport {
  const trimmed = code.trim();
  const isSvg = isExactSvgInput(trimmed);
  const isRawPath = isSvg && !/<svg[\s>]/i.test(trimmed) && !/^</.test(trimmed);
  const sanitizedSvg = isSvg ? normalizeSvgInput(trimmed) : '';
  const warnings: string[] = [];

  if (/<script/i.test(trimmed) || /\son[a-z]+\s*=/i.test(trimmed)) {
    warnings.push('Active scripts or event handlers were stripped from the SVG for safety.');
  }

  const dAttributes = [...sanitizedSvg.matchAll(/\bd\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
  const shapeTagCount = (
    sanitizedSvg.match(/<(path|rect|circle|ellipse|polygon|polyline)\b/gi) ?? []
  ).length;

  const commandsByType: Record<string, number> = {};
  let commandCount = 0;
  for (const d of dAttributes) {
    const cmds = d.match(/[MLHVCSQTAZmlhvcsqtaz]/g) ?? [];
    for (const c of cmds) {
      const upper = c.toUpperCase();
      commandsByType[upper] = (commandsByType[upper] ?? 0) + 1;
      commandCount += 1;
    }
  }

  const vbMatch = sanitizedSvg.match(
    /viewBox\s*=\s*"\s*([-+]?\d*\.?\d+)[\s,]+([-+]?\d*\.?\d+)[\s,]+([-+]?\d*\.?\d+)[\s,]+([-+]?\d*\.?\d+)\s*"/i,
  );
  const viewBox = vbMatch
    ? {
        x: Number(vbMatch[1]),
        y: Number(vbMatch[2]),
        width: Number(vbMatch[3]),
        height: Number(vbMatch[4]),
      }
    : null;

  return {
    isSvg,
    isRawPath,
    pathCount: dAttributes.length,
    shapeTagCount,
    commandCount,
    commandsByType,
    viewBox,
    warnings,
    sanitizedSvg,
  };
}

/**
 * Lightweight deterministic language auto-detector for the Monaco code editor.
 */
export function detectCodeLanguage(code: string): DetectedLanguage {
  const trimmed = code.trim();
  if (!trimmed) return 'text';
  if (isExactSvgInput(trimmed)) return 'svg';

  if (/^[{[]/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Not strict JSON; continue heuristics
    }
  }

  if (/\b(gl_FragColor|gl_Position|void\s+main\s*\(\s*\)\s*{|vec[234]\b|mat[234]\b|uniform\s+(float|vec|sampler))/m.test(trimmed)) {
    return 'glsl';
  }
  if (/^\s*(<!doctype html|<html|<div|<section|<main|<style)\b/im.test(trimmed)) {
    return 'html';
  }
  if (/^\s*(def\s+\w+\s*\(|import\s+(numpy|math|matplotlib|bpy|trimesh)|from\s+\w+\s+import\b|class\s+\w+\s*:)/m.test(trimmed)) {
    return 'python';
  }
  if (/\b(fn\s+\w+|let\s+mut\s+|impl\s+\w+|println!|use\s+std::)\b/.test(trimmed)) {
    return 'rust';
  }
  if (/([.#][\w-]+\s*\{[^}]*:[^}]*;\s*\})/s.test(trimmed) && !/\b(const|let|function|return)\b/.test(trimmed)) {
    return 'css';
  }
  if (/\b(interface\s+\w+|type\s+\w+\s*=|:\s*(number|string|boolean|THREE\.\w+)|import\s+type\b)\b/.test(trimmed)) {
    return 'typescript';
  }
  if (/\b(const|let|var|function|export\s+default|new\s+THREE\.|document\.|useFrame|return\s+<)\b/.test(trimmed)) {
    return 'javascript';
  }

  return 'text';
}

export function mapLanguageToMonaco(lang: DetectedLanguage): string {
  switch (lang) {
    case 'svg':
    case 'html':
      return 'html';
    case 'typescript':
      return 'typescript';
    case 'javascript':
      return 'javascript';
    case 'python':
      return 'python';
    case 'css':
      return 'css';
    case 'json':
      return 'json';
    case 'rust':
      return 'rust';
    case 'glsl':
      return 'c';
    case 'text':
    default:
      return 'plaintext';
  }
}

export interface ProviderStatus {
  id: CodeTo3DProviderId;
  label: string;
  configured: boolean;
  kind: 'cloud_free' | 'local';
  model: string;
  note: string;
}

export interface CodeTo3DGenerateResponse {
  ok: boolean;
  providerUsed: CodeTo3DProviderId;
  modelUsed: string;
  code: string;
  summary: string;
  attempt: number;
  maxRetries: number;
  securityFlags: string[];
  truncated: boolean;
  queueWaitMs: number;
}
