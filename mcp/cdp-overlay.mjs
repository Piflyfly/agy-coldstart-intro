import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(__dirname, '..');
export const WEB_ROOT = path.join(PLUGIN_ROOT, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg'
};

export function getStateDir() {
  const fromEnv = (process.env.AGY_COLDSTART_STATE_DIR || '').trim();
  const dir = fromEnv || path.join(PLUGIN_ROOT, '.state');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getStateFilePath() {
  return path.join(getStateDir(), 'state.json');
}

export function readState() {
  const file = getStateFilePath();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      autoPlayEnabled: parsed.autoPlayEnabled !== false,
      lastBrowserGuid: typeof parsed.lastBrowserGuid === 'string' ? parsed.lastBrowserGuid : null,
      lastPlayedAt: parsed.lastPlayedAt || null,
      playCount: Number(parsed.playCount) || 0
    };
  } catch {
    return {
      autoPlayEnabled: true,
      lastBrowserGuid: null,
      lastPlayedAt: null,
      playCount: 0
    };
  }
}

export function writeState(patch) {
  const next = { ...readState(), ...patch };
  const file = getStateFilePath();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return next;
}

export function getDevToolsActivePortPath() {
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  return path.join(appData, 'Antigravity', 'DevToolsActivePort');
}

export function readDevToolsInfo() {
  const dtpPath = getDevToolsActivePortPath();
  if (!fs.existsSync(dtpPath)) return null;
  try {
    const lines = fs.readFileSync(dtpPath, 'utf8').trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const port = Number(lines[0]);
    const browserPath = lines[1] || '';
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { port, browserPath, dtpPath };
  } catch {
    return null;
  }
}

export async function findAntigravityMainTarget(cdpPort, excludePorts = []) {
  const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
    signal: AbortSignal.timeout(3000)
  });
  if (!resp.ok) throw new Error(`CDP target query failed: HTTP ${resp.status}`);
  const targets = await resp.json();
  const excluded = new Set(excludePorts.map(String));

  const candidates = targets.filter((t) => {
    if (!t || t.type !== 'page' || !t.webSocketDebuggerUrl || !t.url) return false;
    let parsed;
    try {
      parsed = new URL(t.url);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return false;
    if (excluded.has(parsed.port)) return false;
    // Exclude preview/helper tabs on 18423
    if (parsed.port === '18423') return false;
    return true;
  });

  if (candidates.length === 0) return null;
  // Prefer the main Antigravity workbench window (title contains "Antigravity" and path starts with /c/ or /)
  const byTitle = candidates.find((t) => typeof t.title === 'string' && t.title.includes('Antigravity'));
  return byTitle || candidates[0];
}

export async function cdpEvaluate(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 4000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = (err) => { clearTimeout(timer); reject(new Error(`CDP WebSocket error: ${err?.message || 'failed'}`)); };
  });

  try {
    const id = Math.floor(Math.random() * 1e9) + 1;
    const payload = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP evaluate timeout')), 6000);
      const onMessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.id === id) {
            clearTimeout(timer);
            ws.removeEventListener('message', onMessage);
            resolve(msg);
          }
        } catch {}
      };
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      }));
    });
    if (payload.error) throw new Error(`CDP error: ${payload.error.message}`);
    if (payload.result?.exceptionDetails) {
      throw new Error(`Page exception: ${payload.result.exceptionDetails.text}`);
    }
    return payload.result?.result?.value;
  } finally {
    try { ws.close(); } catch {}
  }
}

/**
 * Starts an ephemeral 127.0.0.1 HTTP server serving the 2K 60fps intro assets
 * with full HTTP Range (206 Partial Content) support for instant MP4/MP3 playback.
 */
export function startEphemeralMediaServer({ onDone, idleTimeoutMs = 5 * 60 * 1000 } = {}) {
  const token = crypto.randomBytes(12).toString('hex');
  let closed = false;
  let idleTimer = null;

  const server = http.createServer((req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      if (urlObj.pathname === '/done') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        });
        res.end();
        if (urlObj.searchParams.get('token') === token && typeof onDone === 'function') {
          onDone();
        }
        return;
      }

      let relPath = decodeURIComponent(urlObj.pathname);
      if (relPath === '/' || relPath === '') relPath = '/index.html';
      const safePath = path.normalize(path.join(WEB_ROOT, relPath));
      if (!safePath.startsWith(WEB_ROOT) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(safePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const stat = fs.statSync(safePath);
      const total = stat.size;
      const range = req.headers.range;

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        if (start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Content-Type': contentType,
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(safePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(safePath).pipe(res);
      }
    } catch {
      res.writeHead(500);
      res.end('Server error');
    }
  });

  const close = () => {
    if (closed) return;
    closed = true;
    if (idleTimer) clearTimeout(idleTimer);
    try { server.close(); } catch {}
  };

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      idleTimer = setTimeout(close, idleTimeoutMs);
      if (idleTimer.unref) idleTimer.unref();
      resolve({
        port: addr.port,
        token,
        origin: `http://127.0.0.1:${addr.port}`,
        url: `http://127.0.0.1:${addr.port}/index.html?embed=1&token=${token}`,
        close
      });
    });
  });
}

let activeMediaServer = null;

export function closeActiveMediaServer() {
  if (activeMediaServer) {
    activeMediaServer.close();
    activeMediaServer = null;
  }
}

/**
 * Injects the isolated 2K 60fps interactive intro iframe into Antigravity's main window via CDP.
 * Zero modification to app.asar, config.json, or React #root.
 */
export async function launchOverlayInAntigravity({ force = false } = {}) {
  const dtp = readDevToolsInfo();
  if (!dtp) {
    return { ok: false, reason: 'NO_DEVTOOLS_PORT', message: 'DevToolsActivePort not found. Launch Antigravity with --remote-debugging-port=0.' };
  }

  const state = readState();
  if (!force) {
    if (!state.autoPlayEnabled) {
      return { ok: false, reason: 'AUTOPLAY_PAUSED', message: 'Auto-play is currently paused.' };
    }
    if (state.lastBrowserGuid && state.lastBrowserGuid === dtp.browserPath) {
      return { ok: false, reason: 'ALREADY_PLAYED_THIS_LAUNCH', message: 'Intro already played for this Antigravity launch.' };
    }
  }

  closeActiveMediaServer();
  const srv = await startEphemeralMediaServer({
    onDone: () => {
      setTimeout(() => {
        if (activeMediaServer === srv) {
          srv.close();
          activeMediaServer = null;
        }
      }, 1500).unref?.();
    }
  });
  activeMediaServer = srv;

  const target = await findAntigravityMainTarget(dtp.port, [srv.port]);
  if (!target) {
    closeActiveMediaServer();
    return { ok: false, reason: 'NO_MAIN_TARGET', message: 'Antigravity main window target not found on CDP.' };
  }

  const injectExpr = `(() => {
    const EXISTING_ID = 'agy-coldstart-intro-frame';
    const existing = document.getElementById(EXISTING_ID);
    if (existing) {
      if (!${JSON.stringify(force)}) return { status: 'already_active' };
      try { existing.remove(); } catch (_) {}
    }

    const expectedOrigin = ${JSON.stringify(srv.origin)};
    const iframeUrl = ${JSON.stringify(srv.url)};
    const donePingUrl = ${JSON.stringify(`${srv.origin}/done?token=${srv.token}`)};

    const iframe = document.createElement('iframe');
    iframe.id = EXISTING_ID;
    iframe.src = iframeUrl;
    iframe.setAttribute('allow', 'autoplay');
    iframe.setAttribute('allowtransparency', 'true');
    iframe.style.cssText = [
      'position:fixed',
      'inset:0',
      'width:100vw',
      'height:100vh',
      'border:0',
      'margin:0',
      'padding:0',
      'z-index:2147483647',
      'background:#050810',
      'opacity:1',
      'transition:opacity 0.45s ease'
    ].join(';');

    let cleaned = false;
    function teardown() {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeydown, true);
      window.__AGY_COLDSTART_ACTIVE__ = false;
      iframe.style.pointerEvents = 'none';
      iframe.style.opacity = '0';
      setTimeout(() => { try { iframe.remove(); } catch (_) {} }, 480);
      fetch(donePingUrl, { mode: 'no-cors' }).catch(() => {});
    }

    function onMessage(ev) {
      if (ev.origin !== expectedOrigin) return;
      const d = ev.data;
      if (!d || d.source !== 'agy-coldstart-intro') return;
      if (d.type === 'AGY_COLDSTART_READY') {
        // Flip iframe surface transparent so Act 6 starlight bloom dissolves directly into live Antigravity UI!
        setTimeout(() => { iframe.style.background = 'transparent'; }, 120);
        try { iframe.focus(); } catch (_) {}
      } else if (d.type === 'AGY_COLDSTART_DONE') {
        teardown();
      }
    }

    function onKeydown(ev) {
      if (ev.key === 'Escape') {
        teardown();
      }
    }

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeydown, true);
    window.__AGY_COLDSTART_ACTIVE__ = true;
    document.documentElement.appendChild(iframe);
    try { iframe.focus(); } catch (_) {}
    return { status: 'injected', title: document.title, size: [window.innerWidth, window.innerHeight] };
  })()`;

  const result = await cdpEvaluate(target.webSocketDebuggerUrl, injectExpr);
  if (result?.status === 'injected') {
    writeState({
      lastBrowserGuid: dtp.browserPath,
      lastPlayedAt: new Date().toISOString(),
      playCount: state.playCount + 1
    });
  } else {
    closeActiveMediaServer();
  }

  return {
    ok: result?.status === 'injected' || result?.status === 'already_active',
    result,
    cdpPort: dtp.port,
    browserGuid: dtp.browserPath,
    mediaPort: srv.port,
    targetTitle: target.title
  };
}

export function checkBundledAssets() {
  const required = [
    'index.html',
    'styles.css',
    'intro-engine.js',
    'assets/epicv14_2k_sceneA.webp',
    'assets/epicv14_2k_sceneB.webp',
    'assets/epicv14_2k_sceneC.webp',
    'assets/epicv14_2k_sceneD.webp',
    'assets/epicv14_2k_clip1_approach_60fps.mp4',
    'assets/epicv14_2k_clip2_turn_60fps.mp4',
    'assets/epicv14_rock1.webp',
    'assets/epicv14_rock2.webp',
    'assets/epicv14_rock3.webp',
    'assets/epicv14_rock4.webp',
    'assets/welcome_zh.mp3',
    'assets/audio/lunar_ambience.mp3',
    'assets/audio/approach_rush.mp3',
    'assets/audio/rhine_deploy.mp3',
    'assets/audio/rhine_verify.mp3',
    'assets/audio/hyper_ascent.mp3',
    'assets/audio/airlock_door.mp3',
    'assets/audio/hope_star_chime.mp3',
    'assets/audio/orbital_score.mp3',
    'assets/audio/welcome_en_cinema.mp3'
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(WEB_ROOT, rel)));
  return { ok: missing.length === 0, total: required.length, missing };
}
