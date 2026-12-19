export const MAX_GENERATED_CODE_CHARS = 24_000;

/**
 * Strict Content Security Policy enforced inside the sandboxed Code-to-3D iframe.
 * Blocks all network connections, frames, objects, workers, and external fonts/scripts.
 */
export const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "connect-src 'none'",
  "font-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
].join('; ');

export const IFRAME_SANDBOX_ATTR = 'allow-scripts';

interface SecurityRule {
  id: string;
  label: string;
  pattern: RegExp;
}

const DISALLOWED_PATTERNS: SecurityRule[] = [
  { id: 'network_fetch', label: 'fetch() network call', pattern: /\bfetch\s*\(/i },
  { id: 'network_xhr', label: 'XMLHttpRequest network call', pattern: /\bXMLHttpRequest\b/i },
  { id: 'network_ws', label: 'WebSocket connection', pattern: /\bWebSocket\b/i },
  { id: 'network_sse', label: 'EventSource connection', pattern: /\bEventSource\b/i },
  { id: 'network_beacon', label: 'navigator.sendBeacon call', pattern: /\bsendBeacon\s*\(/i },
  { id: 'storage_local', label: 'localStorage access', pattern: /\blocalStorage\b/i },
  { id: 'storage_session', label: 'sessionStorage access', pattern: /\bsessionStorage\b/i },
  { id: 'storage_indexeddb', label: 'indexedDB access', pattern: /\bindexedDB\b/i },
  { id: 'cookie_access', label: 'document.cookie access', pattern: /\bdocument\.cookie\b/i },
  { id: 'parent_access', label: 'window.parent access', pattern: /\b(window\.)?parent\.(document|location|postMessage|localStorage|cookie)/i },
  { id: 'top_access', label: 'window.top access', pattern: /\b(window\.)?top\.(document|location|localStorage)/i },
  { id: 'dynamic_import', label: 'Dynamic import() URL', pattern: /\bimport\s*\(/i },
  { id: 'script_injection', label: 'External script tag', pattern: /<script\b/i },
];

export interface SecurityScanResult {
  safe: boolean;
  violations: Array<{ id: string; label: string }>;
}

/**
 * Static pre-flight scanner catching disallowed browser/network/escape APIs in
 * LLM-generated Three.js scene code.
 */
export function scanGeneratedCodeSecurity(code: string): SecurityScanResult {
  const violations: Array<{ id: string; label: string }> = [];
  for (const rule of DISALLOWED_PATTERNS) {
    if (rule.pattern.test(code)) {
      violations.push({ id: rule.id, label: rule.label });
    }
  }
  return {
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Enforces an explicit output size ceiling on LLM-generated code.
 */
export function enforceCodeSizeLimit(
  rawCode: string,
  maxChars: number = MAX_GENERATED_CODE_CHARS,
): { code: string; truncated: boolean } {
  const cleaned = rawCode.trim();
  if (cleaned.length <= maxChars) {
    return { code: cleaned, truncated: false };
  }
  return { code: cleaned.slice(0, maxChars), truncated: true };
}

/**
 * Safely encodes JavaScript code to embed inside an inline `<script>` block without
 * allowing `</script>` breakout.
 */
function escapeScriptContent(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

export interface BuildSandboxOptions {
  threeRuntimeJs: string;
  userCode: string;
  backgroundHex?: string;
  runId: string;
  existingModelMode?: boolean;
  scrollProgress?: number;
}

/**
 * Builds the complete isolated `srcDoc` HTML string for the `sandbox="allow-scripts"` iframe.
 * Inside the iframe:
 *  - CSP blocks all network/frame/worker/object access.
 *  - Runtime shims explicitly neutralize fetch, XHR, WebSocket, EventSource, sendBeacon,
 *    localStorage, sessionStorage, indexedDB, and document.cookie so any escape attempt throws.
 *  - Real Three.js runs locally with zero CDN calls.
 *  - Errors in compilation, setup, or animation frames are posted back to the parent via postMessage.
 */
export function buildSandboxedSceneSrcDoc(options: BuildSandboxOptions): string {
  const bgHex = /^#[0-9a-fA-F]{6}$/.test(options.backgroundHex ?? '')
    ? options.backgroundHex!
    : '#ECEEF1';
  const safeRunId = JSON.stringify(options.runId);
  const safeBg = JSON.stringify(bgHex);
  const safeScroll = Number(Math.max(0, Math.min(1, options.scrollProgress ?? 0.35)).toFixed(3));
  const safeModelMode = Boolean(options.existingModelMode);
  const safeUserCodeLiteral = JSON.stringify(options.userCode).replace(/<\/script/gi, '<\\/script');
  const safeThreeJs = escapeScriptContent(options.threeRuntimeJs);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${bgHex}; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    canvas { display: block; width: 100% !important; height: 100% !important; cursor: grab; }
    canvas:active { cursor: grabbing; }
    #err { position: absolute; inset: 12px; display: none; padding: 12px 14px; border-radius: 8px; background: rgba(254,242,242,0.96); border: 1px solid #fecaca; color: #991b1b; font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow: auto; }
  </style>
</head>
<body>
  <div id="err"></div>
  <script>
    (function () {
      var RUN_ID = ${safeRunId};
      var rawPost = window.parent && window.parent.postMessage ? window.parent.postMessage.bind(window.parent) : function () {};

      function reportError(message, phase) {
        var el = document.getElementById('err');
        if (el) { el.style.display = 'block'; el.textContent = String(message || 'Unknown sandbox error'); }
        try { rawPost({ source: 'forma3d-sandbox', runId: RUN_ID, type: 'sandbox_error', phase: phase || 'runtime', message: String(message || 'Unknown error').slice(0, 800) }, '*'); } catch (_) {}
      }
      function reportReady(meta) {
        try { rawPost({ source: 'forma3d-sandbox', runId: RUN_ID, type: 'sandbox_ready', meta: meta || {} }, '*'); } catch (_) {}
      }
      function reportBlocked(api) {
        try { rawPost({ source: 'forma3d-sandbox', runId: RUN_ID, type: 'sandbox_blocked', api: String(api) }, '*'); } catch (_) {}
      }

      // Hardened runtime shims (defense-in-depth on top of opaque sandbox + CSP)
      function deny(api) {
        return function () {
          reportBlocked(api);
          throw new Error('Blocked by sandbox policy: ' + api);
        };
      }
      try { Object.defineProperty(window, 'fetch', { value: deny('fetch'), writable: false, configurable: false }); } catch (_) {}
      try { Object.defineProperty(window, 'XMLHttpRequest', { value: deny('XMLHttpRequest'), writable: false, configurable: false }); } catch (_) {}
      try { Object.defineProperty(window, 'WebSocket', { value: deny('WebSocket'), writable: false, configurable: false }); } catch (_) {}
      try { Object.defineProperty(window, 'EventSource', { value: deny('EventSource'), writable: false, configurable: false }); } catch (_) {}
      try {
        if (navigator && typeof navigator.sendBeacon === 'function') {
          Object.defineProperty(navigator, 'sendBeacon', { value: deny('navigator.sendBeacon'), writable: false, configurable: false });
        }
      } catch (_) {}
      try { Object.defineProperty(window, 'localStorage', { get: deny('localStorage'), configurable: false }); } catch (_) {}
      try { Object.defineProperty(window, 'sessionStorage', { get: deny('sessionStorage'), configurable: false }); } catch (_) {}
      try { Object.defineProperty(window, 'indexedDB', { get: deny('indexedDB'), configurable: false }); } catch (_) {}
      try { Object.defineProperty(document, 'cookie', { get: deny('document.cookie'), set: deny('document.cookie'), configurable: false }); } catch (_) {}

      window.addEventListener('error', function (ev) {
        reportError(ev.message || (ev.error && ev.error.message) || 'Script error', 'runtime');
      });
      window.addEventListener('unhandledrejection', function (ev) {
        reportError(ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason), 'promise');
      });

      window.__FORMA3D_REPORT_ERROR__ = reportError;
      window.__FORMA3D_REPORT_READY__ = reportReady;
      window.__FORMA3D_STATE__ = { scrollProgress: ${safeScroll}, pointerX: 0, pointerY: 0, existingModelMode: ${safeModelMode} };
      window.addEventListener('message', function (ev) {
        if (ev.data && ev.data.type === 'forma3d_scroll' && typeof ev.data.progress === 'number') {
          window.__FORMA3D_STATE__.scrollProgress = Math.max(0, Math.min(1, ev.data.progress));
        }
      });
    })();
  </script>
  <script>${safeThreeJs}</script>
  <script>
    (function () {
      var reportError = window.__FORMA3D_REPORT_ERROR__;
      var reportReady = window.__FORMA3D_REPORT_READY__;
      var BG_HEX = ${safeBg};
      var USER_CODE = ${safeUserCodeLiteral};

      try {
        if (!window.THREE) {
          throw new Error('Three.js runtime failed to load inside sandbox.');
        }
        var THREE = window.THREE;
        var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        document.body.appendChild(renderer.domElement);

        var scene = new THREE.Scene();
        scene.background = new THREE.Color(BG_HEX);

        var camera = new THREE.PerspectiveCamera(40, Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight), 0.1, 100);
        camera.position.set(3.2, 2.3, 4.0);
        camera.lookAt(0, 0.4, 0);

        // Balanced default studio lighting
        scene.add(new THREE.HemisphereLight(0xf0f5ff, 0xcfd6e1, 1.05));
        var key = new THREE.DirectionalLight(0xfff7eb, 1.9);
        key.position.set(5, 7, 5);
        scene.add(key);
        var rim = new THREE.DirectionalLight(0xdbeafe, 0.9);
        rim.position.set(-4, 3, -4);
        scene.add(rim);
        var grid = new THREE.GridHelper(10, 20, 0xbac2ce, 0xd6dbe3);
        scene.add(grid);

        // Root group users attach meshes/animations into
        var root = new THREE.Group();
        scene.add(root);

        // For "Apply animation to existing model" mode, seed a clean stand-in pedestal sculpture
        if (window.__FORMA3D_STATE__.existingModelMode) {
          var standIn = new THREE.Mesh(
            new THREE.TorusKnotGeometry(0.62, 0.21, 96, 20),
            new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.28, metalness: 0.45 })
          );
          standIn.position.y = 0.85;
          root.add(standIn);
        }

        // Gentle pointer-drag orbit camera (zero external OrbitControls needed)
        var yaw = 0.65, pitch = 0.42, radius = 5.2, dragging = false, lastX = 0, lastY = 0;
        function updateCam() {
          camera.position.set(
            Math.sin(yaw) * Math.cos(pitch) * radius,
            Math.max(0.25, Math.sin(pitch) * radius + 0.4),
            Math.cos(yaw) * Math.cos(pitch) * radius
          );
          camera.lookAt(0, 0.55, 0);
        }
        updateCam();
        renderer.domElement.addEventListener('pointerdown', function (e) { dragging = true; lastX = e.clientX; lastY = e.clientY; });
        window.addEventListener('pointerup', function () { dragging = false; });
        window.addEventListener('pointermove', function (e) {
          window.__FORMA3D_STATE__.pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
          window.__FORMA3D_STATE__.pointerY = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
          if (!dragging) return;
          yaw -= (e.clientX - lastX) * 0.008;
          pitch = Math.max(-0.2, Math.min(1.25, pitch + (e.clientY - lastY) * 0.006));
          lastX = e.clientX; lastY = e.clientY;
          updateCam();
        });
        renderer.domElement.addEventListener('wheel', function (e) {
          e.preventDefault();
          radius = Math.max(1.8, Math.min(14, radius + e.deltaY * 0.004));
          updateCam();
        }, { passive: false });

        window.addEventListener('resize', function () {
          camera.aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
          camera.updateProjectionMatrix();
          renderer.setSize(window.innerWidth, window.innerHeight);
        });

        // Execute user/LLM code inside strict function scope with explicit safe globals
        var buildFn = new Function('THREE', 'scene', 'camera', 'renderer', 'root', 'state', USER_CODE);
        var maybeCallback = buildFn(THREE, scene, camera, renderer, root, window.__FORMA3D_STATE__);
        var onFrame = typeof maybeCallback === 'function' ? maybeCallback : (maybeCallback && typeof maybeCallback.onFrame === 'function' ? maybeCallback.onFrame : null);

        var clock = new THREE.Clock();
        var frameCount = 0;
        var halted = false;

        // Render first frame synchronously to catch immediate runtime issues right away
        if (onFrame) {
          onFrame(0, 0.016, window.__FORMA3D_STATE__);
        }
        renderer.render(scene, camera);

        var meshCount = 0;
        scene.traverse(function (o) { if (o && o.isMesh) meshCount += 1; });
        reportReady({ meshCount: meshCount });

        function loop() {
          if (halted) return;
          var dt = Math.min(clock.getDelta(), 0.05);
          var elapsed = clock.getElapsedTime();
          try {
            if (onFrame) onFrame(elapsed, dt, window.__FORMA3D_STATE__);
            renderer.render(scene, camera);
            frameCount += 1;
            requestAnimationFrame(loop);
          } catch (err) {
            halted = true;
            reportError(err && err.message ? err.message : String(err), 'frame');
          }
        }
        requestAnimationFrame(loop);
      } catch (err) {
        reportError(err && err.message ? err.message : String(err), 'init');
      }
    })();
  </script>
</body>
</html>`;
}
