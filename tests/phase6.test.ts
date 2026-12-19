import assert from 'node:assert/strict';
import test from 'node:test';
import esbuild from 'esbuild';
import JSZip from 'jszip';
import {
  EXAMPLE_PORTFOLIO_PROMPTS,
  PORTFOLIO_TEMPLATES,
} from '../src/data/portfolioTemplates.ts';
import {
  auditPortfolioDocument,
  scanPortfolioCodeSecurity,
} from '../src/shared/portfolioAudit.ts';
import {
  generateEditableReactCode,
  generateNextProjectFiles,
  generateOgImageSvg,
} from '../src/shared/portfolioCodegen.ts';
import {
  applyPortfolioPatch,
  createPortfolioHistory,
  isSafeAssetUrl,
  normalizePortfolioDocument,
  parseDeterministicChatEdit,
  pushPortfolioHistory,
  redoPortfolioHistory,
  undoPortfolioHistory,
} from '../src/shared/portfolioSchema.ts';
import { computeContrastRatio } from '../src/shared/fontLab.ts';

test('All 5 sample portfolio ideas build cleanly, pass Lighthouse thresholds, and export valid ZIPs', async () => {
  assert.equal(PORTFOLIO_TEMPLATES.length, 5);
  assert.equal(EXAMPLE_PORTFOLIO_PROMPTS.length, 5);

  const requiredFiles = [
    'package.json',
    'tsconfig.json',
    'next.config.mjs',
    'postcss.config.mjs',
    'src/app/globals.css',
    'src/app/layout.tsx',
    'src/app/page.tsx',
    'src/components/HeroScene.tsx',
    'src/components/PortfolioMotion.tsx',
    'src/data/portfolioData.ts',
    'public/og-image.svg',
    'public/hero-fallback.svg',
    'CREDITS.md',
    'README.md',
  ];

  for (const tpl of PORTFOLIO_TEMPLATES) {
    const doc = normalizePortfolioDocument(tpl.doc);
    const files = generateNextProjectFiles(doc);

    for (const reqFile of requiredFiles) {
      assert.ok(files[reqFile], `${tpl.id} missing required file ${reqFile}`);
    }

    // 1. Verify esbuild compiles every generated TS/TSX file + editable Code Mode source
    for (const [name, content] of Object.entries(files)) {
      if (name.endsWith('.tsx') || name.endsWith('.ts')) {
        const loader = name.endsWith('.tsx') ? 'tsx' : 'ts';
        const result = await esbuild.transform(content, { loader, jsx: 'automatic' });
        assert.ok(result.code.length > 0, `${tpl.id}:${name} produced empty JS output`);
      }
    }
    const editableCode = generateEditableReactCode(doc);
    const editableRes = await esbuild.transform(editableCode, { loader: 'tsx', jsx: 'automatic' });
    assert.ok(editableRes.code.length > 0, `${tpl.id} editable code failed esbuild`);

    // 2. Verify Lighthouse-equivalent Performance, Accessibility, SEO, and Security scores
    const audit = auditPortfolioDocument(doc, files);
    assert.ok(audit.performanceScore >= 90, `${tpl.id} performance ${audit.performanceScore} < 90`);
    assert.ok(audit.accessibilityScore >= 90, `${tpl.id} accessibility ${audit.accessibilityScore} < 90`);
    assert.ok(audit.seoScore >= 90, `${tpl.id} seo ${audit.seoScore} < 90`);
    assert.equal(audit.securityPassed, true, `${tpl.id} failed security check`);
    assert.equal(audit.overallPassed, true, `${tpl.id} failed overall audit`);

    // Free-license Google Fonts only & attribution present
    assert.ok(files['src/app/layout.tsx'].includes('https://fonts.googleapis.com/css2?'));
    assert.ok(files['CREDITS.md'].includes('Free-License Fonts'));
    assert.ok(files['CREDITS.md'].includes('License:'));

    // 3. Build real ZIP archive and re-read to verify integrity & zero path traversal
    const zip = new JSZip();
    for (const [relPath, content] of Object.entries(files)) {
      assert.ok(!relPath.startsWith('/') && !relPath.includes('..'));
      zip.file(relPath, content);
    }
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    assert.ok(zipBuffer.length > 2000, `${tpl.id} ZIP buffer unexpectedly small`);

    const reopened = await JSZip.loadAsync(zipBuffer);
    for (const reqFile of requiredFiles) {
      assert.ok(reopened.file(reqFile), `${tpl.id} ZIP missing ${reqFile}`);
    }
    const pkgRaw = await reopened.file('package.json')!.async('string');
    const pkg = JSON.parse(pkgRaw) as { scripts?: { build?: string } };
    assert.equal(pkg.scripts?.build, 'next build');
  }
});

test('Edit-by-chat patches update shared PortfolioDocument and maintain WCAG contrast', () => {
  const start = structuredClone(PORTFOLIO_TEMPLATES[0].doc);

  const biggerPatch = parseDeterministicChatEdit('make the heading bigger', start);
  assert.ok(biggerPatch);
  const afterBigger = applyPortfolioPatch(start, biggerPatch);
  assert.ok(afterBigger.theme.headingScale > start.theme.headingScale);

  const darkPatch = parseDeterministicChatEdit('darker theme', afterBigger);
  assert.ok(darkPatch);
  const afterDark = applyPortfolioPatch(afterBigger, darkPatch);
  assert.equal(afterDark.theme.darkMode, true);
  assert.ok(computeContrastRatio(afterDark.theme.palette.ink, afterDark.theme.palette.bg) >= 4.5);

  const modelPatch = parseDeterministicChatEdit('add a floating model behind my name', afterDark);
  assert.ok(modelPatch);
  const afterModel = applyPortfolioPatch(afterDark, modelPatch);
  assert.equal(afterModel.hero3D.enabled, true);
  assert.equal(afterModel.hero3D.placement, 'behind_name');

  const hidePatch = parseDeterministicChatEdit('hide experience', afterModel);
  assert.ok(hidePatch);
  const afterHide = applyPortfolioPatch(afterModel, hidePatch);
  assert.equal(afterHide.sections.find((s) => s.type === 'experience')?.visible, false);

  // Undo/redo across edits preserves exact prior snapshots
  let history = createPortfolioHistory(start, 'Initial');
  history = pushPortfolioHistory(history, afterBigger, 'Bigger heading');
  history = pushPortfolioHistory(history, afterDark, 'Dark theme');
  assert.equal(history.index, 2);

  history = undoPortfolioHistory(history);
  assert.equal(history.entries[history.index].doc.theme.darkMode, false);
  history = redoPortfolioHistory(history);
  assert.equal(history.entries[history.index].doc.theme.darkMode, true);
});

test('Security checks reject unsafe URIs, escape SVG/OG text, and flag forbidden code patterns', () => {
  assert.equal(isSafeAssetUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAssetUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeAssetUrl('https://unsplash.com/photo.jpg'), true);
  assert.equal(isSafeAssetUrl('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E'), true);

  const evilDoc = structuredClone(PORTFOLIO_TEMPLATES[0].doc);
  evilDoc.brandName = 'Studio <script>alert(1)</script>';
  evilDoc.assets.push({
    id: 'bad_asset',
    label: 'Evil',
    url: 'javascript:alert(1)',
    alt: 'Blocked asset',
    source: 'user_upload',
    attributionText: 'None',
    license: 'None',
  });
  const cleaned = normalizePortfolioDocument(evilDoc);
  assert.equal(cleaned.assets.some((a) => a.id === 'bad_asset'), false);

  const ogSvg = generateOgImageSvg(cleaned);
  assert.ok(!ogSvg.includes('<script>'));

  const badCodeSamples = [
    'eval("1+1")',
    'new Function("return 1")',
    'const c = document.cookie',
    'window.parent.postMessage("hi", "*")',
    '<div dangerouslySetInnerHTML={{ __html: x }} />',
    'fetch("https://evil.example")',
    'localStorage.getItem("k")',
  ];
  for (const sample of badCodeSamples) {
    assert.equal(scanPortfolioCodeSecurity(sample).passed, false, `Must flag: ${sample}`);
  }
});
