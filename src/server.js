// vibe-voice server.
//
// Sits in front of your app (a reverse proxy to a dev server, or a static
// folder) and injects a small overlay into every HTML page. The overlay takes a
// screenshot every few seconds, and when you press space it pauses, listens to
// what you say, and posts your words plus the recent screenshots back here.
// Each piece of feedback is saved as a "round" on disk, where the coding agent
// picks it up with `vibe-voice wait`.

import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ScreenGrabber, VIEWER_HTML } from './screen.js';
import { PLAYER_HTML } from './player.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const PREFIX = '/__vibe';
const MAX_BODY = 60 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// Runs before the app's own scripts so early errors are caught too.
const ERROR_HOOK = `(function(){var E=window.__VIBE_ERRORS__=window.__VIBE_ERRORS__||[];function p(m){E.push(new Date().toISOString().slice(11,19)+' '+m);if(E.length>50)E.shift();}
var ce=console.error;console.error=function(){try{p('console.error: '+[].map.call(arguments,function(a){return a&&a.stack?a.stack:typeof a==='object'?JSON.stringify(a):String(a)}).join(' '))}catch(e){}return ce.apply(console,arguments)};
addEventListener('error',function(e){if(e.message)p('uncaught: '+e.message+(e.filename?' at '+e.filename+':'+e.lineno:'')+(e.error&&e.error.stack?'\\n'+e.error.stack:''))});
addEventListener('unhandledrejection',function(e){var r=e.reason;p('unhandled rejection: '+(r&&r.stack?r.stack:String(r)))});})();`;

export function injectTag(html, tag) {
  // As early as possible, so the error hook sees the app's own startup errors.
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doc = /<!doctype[^>]*>|<html(\s[^>]*)?>/i.exec(html);
  if (doc) return html.slice(0, doc.index + doc[0].length) + tag + html.slice(doc.index + doc[0].length);
  return tag + html;
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function decodeDataUrl(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/s.exec(dataUrl || '');
  if (!m) return null;
  return { ext: m[1] === 'jpeg' ? 'jpg' : m[1], buf: Buffer.from(m[2], 'base64') };
}

/**
 * Persistent store of feedback rounds, one folder per round:
 *   <dataDir>/rounds/0001/feedback.md
 *   <dataDir>/rounds/0001/feedback.json
 *   <dataDir>/rounds/0001/shot-01.jpg ...
 */
export class RoundStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.roundsDir = path.join(dataDir, 'rounds');
    fs.mkdirSync(this.roundsDir, { recursive: true });
    this.statePath = path.join(dataDir, 'state.json');
    this.state = { lastRound: 0, delivered: 0 };
    try {
      Object.assign(this.state, JSON.parse(fs.readFileSync(this.statePath, 'utf8')));
    } catch {}
    // Rounds already on disk count, even if state.json was lost.
    for (const name of fs.readdirSync(this.roundsDir)) {
      const n = parseInt(name, 10);
      if (n > this.state.lastRound) this.state.lastRound = n;
    }
    this.waiters = [];
  }

  saveState() {
    fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2));
  }

  roundDir(n) {
    return path.join(this.roundsDir, String(n).padStart(4, '0'));
  }

  setPause(feedback) {
    const dir = path.join(this.dataDir, 'pause');
    fs.rmSync(dir, { recursive: true, force: true });
    const record = this.write(dir, 'pause', feedback);
    return record;
  }

  getPause() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dataDir, 'pause', 'feedback.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  add(feedback) {
    const n = ++this.state.lastRound;
    const record = this.write(this.roundDir(n), n, feedback);
    this.saveState();

    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
    return record;
  }

  write(dir, n, feedback) {
    fs.mkdirSync(dir, { recursive: true });

    const shots = [];
    (feedback.shots || []).forEach((s, i) => {
      const decoded = decodeDataUrl(s.dataUrl);
      if (!decoded) return;
      const file = path.join(dir, `shot-${String(i + 1).padStart(2, '0')}.${decoded.ext}`);
      fs.writeFileSync(file, decoded.buf);
      shots.push({ file, at: s.at || null, url: s.url || null, paused: !!s.paused, videoTime: s.videoTime ?? null, drawn: !!s.drawn });
    });

    const record = {
      round: n,
      receivedAt: new Date().toISOString(),
      text: String(feedback.text || '').trim(),
      pageUrl: feedback.url || null,
      videoTime: feedback.videoTime ?? null,
      viewport: feedback.viewport || null,
      userAgent: feedback.userAgent || null,
      errors: Array.isArray(feedback.errors) ? feedback.errors.slice(-30) : [],
      shots,
    };
    fs.writeFileSync(path.join(dir, 'feedback.json'), JSON.stringify(record, null, 2));
    fs.writeFileSync(path.join(dir, 'feedback.md'), formatRound(record));
    return record;
  }

  get(n) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.roundDir(n), 'feedback.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  /** Oldest round the agent has not picked up yet, or null. */
  nextUndelivered() {
    for (let n = this.state.delivered + 1; n <= this.state.lastRound; n++) {
      const r = this.get(n);
      if (r) return r;
    }
    return null;
  }

  markDelivered(n) {
    if (n > this.state.delivered) {
      this.state.delivered = n;
      this.saveState();
    }
  }

  waitForNew(timeoutMs) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve();
      }, timeoutMs);
      this.waiters.push(done);
    });
  }
}

export function formatRound(r) {
  const lines = [];
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  lines.push(r.round === 'pause' ? '# vibe-voice: where the user paused the video' : `# vibe-voice feedback, round ${r.round}`);
  lines.push('');
  lines.push('## What the user said');
  lines.push('');
  if (r.text) lines.push(r.text.split('\n').map((l) => `> ${l}`).join('\n'));
  else if (r.round === 'pause') lines.push('> (their feedback is their latest chat message; these frames are what they were looking at)');
  else lines.push('> (nothing was said; look at the screenshots)');
  lines.push('');
  lines.push('## Context');
  lines.push('');
  if (r.videoTime != null) lines.push(`- Paused the recording at ${mmss(r.videoTime)}`);
  else if (r.pageUrl) lines.push(`- Page: ${r.pageUrl}`);
  if (r.viewport) lines.push(`- Viewport: ${r.viewport.width}x${r.viewport.height} @${r.viewport.dpr || 1}x${r.viewport.mobile ? ' (mobile)' : ''}`);
  if (r.userAgent) lines.push(`- Browser: ${r.userAgent}`);
  lines.push('');
  if (r.errors && r.errors.length) {
    lines.push('## Errors in the browser console');
    lines.push('');
    lines.push('```');
    for (const e of r.errors) lines.push(String(e).slice(0, 2000));
    lines.push('```');
    lines.push('');
  }
  lines.push(`## Screenshots (oldest first, ${r.shots.length} total)`);
  lines.push('');
  lines.push('Read every file below with your image viewer; the last one is the moment the user paused.');
  lines.push('');
  for (const s of r.shots) {
    const when = s.videoTime != null ? `video ${mmss(s.videoTime)}` : s.at ? new Date(s.at).toISOString().slice(11, 19) : '?';
    lines.push(`- ${s.file}  (${when}${s.paused ? ', at pause' : ''}${s.drawn ? ', the user drew on it in red' : ''}${s.url && s.videoTime == null ? `, ${s.url}` : ''})`);
  }
  lines.push('');
  return lines.join('\n');
}

function serveFile(res, file, inject) {
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    if (inject && type.startsWith('text/html')) {
      buf = Buffer.from(injectTag(buf.toString('utf8'), inject));
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(buf);
  });
}

// Phones only play a video if the server answers Range requests.
function serveRange(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('no recording yet');
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'video/webm';
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let start = 0;
    let end = st.size - 1;
    if (m) {
      if (m[1] === '' && m[2] !== '') start = Math.max(0, st.size - Number(m[2]));
      else {
        start = Number(m[1]);
        if (m[2] !== '') end = Math.min(end, Number(m[2]));
      }
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'content-range': `bytes */${st.size}` });
        return res.end();
      }
    }
    res.writeHead(m ? 206 : 200, {
      'content-type': type,
      'content-length': end - start + 1,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      ...(m ? { 'content-range': `bytes ${start}-${end}/${st.size}` } : {}),
    });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
}

/**
 * Start the server.
 * opts: { target?: string, dir?: string, port?: number, host?: string,
 *         dataDir: string, interval?: number, keep?: number, send?: number, key?: string }
 */
export function startServer(opts) {
  const store = new RoundStore(opts.dataDir);
  const target = opts.target ? new URL(opts.target) : null;
  const staticDir = opts.dir ? path.resolve(opts.dir) : null;
  const screen = opts.screen ? new ScreenGrabber(opts.dataDir) : null;
  // 'auto' = whichever of <dataDir>/video.mp4 / video.webm is newest right now.
  const videoOpt = opts.video ? (opts.video === 'auto' ? 'auto' : path.resolve(opts.video)) : null;
  const video = videoOpt;
  function currentVideo() {
    if (videoOpt !== 'auto') return videoOpt;
    let best = null;
    for (const name of ['video.mp4', 'video.webm']) {
      try {
        const f = path.join(opts.dataDir, name);
        const m = fs.statSync(f).mtimeMs;
        if (!best || m > best.m) best = { f, m };
      } catch {}
    }
    return best ? best.f : path.join(opts.dataDir, 'video.mp4');
  }
  if (!target && !staticDir && !screen && !video) throw new Error('need a target URL, a static dir, screen mode, or a video');

  const clientConfig = {
    interval: opts.interval ?? 5000,
    keep: opts.keep ?? 12,
    send: opts.send ?? 6,
    key: opts.key ?? 'Space',
    screen: !!screen,
    video: !!video,
  };
  const injectTagHtml =
    `<script>window.__VIBE_VOICE__=${JSON.stringify(clientConfig)};${ERROR_HOOK}</script>` +
    `<script src="${PREFIX}/modern-screenshot.js"></script>` +
    `<script src="${PREFIX}/overlay.js" defer></script>`;

  let status = { state: 'recording', message: '', at: Date.now(), round: store.state.lastRound };
  const sseClients = new Set();
  function setStatus(next) {
    status = { ...status, ...next, at: Date.now() };
    const msg = `data: ${JSON.stringify(status)}\n\n`;
    for (const c of sseClients) c.write(msg);
  }

  let screenshotLib = null;
  function screenshotLibPath() {
    if (!screenshotLib) {
      const main = require.resolve('modern-screenshot');
      screenshotLib = path.join(path.dirname(main), 'index.js'); // UMD build
    }
    return screenshotLib;
  }

  async function handleVibe(req, res, url) {
    const route = url.pathname.slice(PREFIX.length);
    if (route === '/overlay.js') return serveFile(res, path.join(here, 'overlay.js'));
    if (route === '/modern-screenshot.js') return serveFile(res, screenshotLibPath());

    if (route === '/feedback' && req.method === 'POST') {
      let body;
      try {
        body = JSON.parse((await readBody(req)).toString('utf8'));
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message || e) });
      }
      const record = store.add(body);
      setStatus({ state: 'sent', message: 'Sent to the coding agent. Waiting for it to pick it up…', round: record.round });
      console.log(`[vibe-voice] round ${record.round}: "${record.text.slice(0, 80)}" (${record.shots.length} screenshots)`);
      return sendJson(res, 200, { round: record.round });
    }

    if (route === '/next') {
      // Long-poll used by `vibe-voice wait`.
      const timeout = Math.min(parseInt(url.searchParams.get('timeout') || '25000', 10), 120000);
      let r = store.nextUndelivered();
      if (!r) {
        await store.waitForNew(timeout);
        r = store.nextUndelivered();
      }
      if (!r) return sendJson(res, 200, { round: null });
      store.markDelivered(r.round);
      setStatus({ state: 'working', message: 'The coding agent is working on it…', round: r.round });
      return sendJson(res, 200, { round: r.round, markdown: formatRound(r), record: r });
    }

    if (route === '/status' && req.method === 'POST') {
      let body = {};
      try {
        body = JSON.parse((await readBody(req, 1e6)).toString('utf8'));
      } catch {}
      const allowed = ['recording', 'working', 'fixed', 'sent', 'stopped'];
      const state = allowed.includes(body.state) ? body.state : 'working';
      setStatus({ state, message: String(body.message || '').slice(0, 500) });
      return sendJson(res, 200, status);
    }

    if (route === '/status') return sendJson(res, 200, status);

    if (route === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(`retry: 2000\ndata: ${JSON.stringify(status)}\n\n`);
      sseClients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clearInterval(ping);
        sseClients.delete(res);
      });
      return;
    }

    if (route === '/video' && video) return serveRange(req, res, currentVideo());

    if (route === '/pause' && req.method === 'POST') {
      // Where the user paused, with the frames before it. Kept so that feedback
      // given in chat instead of on the page can still be matched to the video.
      let body;
      try {
        body = JSON.parse((await readBody(req)).toString('utf8'));
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message || e) });
      }
      const rec = store.setPause(body);
      console.log(`[vibe-voice] paused at ${rec.videoTime ?? '?'}s (${rec.shots.length} frames kept)`);
      return sendJson(res, 200, { ok: true });
    }

    if (route === '/context') {
      const rec = store.getPause();
      return sendJson(res, 200, rec ? { markdown: formatRound(rec), record: rec } : { markdown: null });
    }

    if (route === '/screen/latest' && screen) {
      try {
        const file = await screen.latest();
        return serveFile(res, file);
      } catch (e) {
        return sendJson(res, 503, { error: String(e.message || e) });
      }
    }

    if (route === '/health') return sendJson(res, 200, { ok: true, target: target?.href || null, dir: staticDir });

    return sendJson(res, 404, { error: 'unknown vibe-voice route' });
  }

  function handleStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    let file = path.join(staticDir, rel);
    if (!file.startsWith(staticDir)) {
      res.writeHead(403);
      return res.end();
    }
    fs.stat(file, (err, st) => {
      if (!err && st.isDirectory()) file = path.join(file, 'index.html');
      else if (err && !path.extname(file)) file = path.join(staticDir, 'index.html'); // SPA fallback
      serveFile(res, file, injectTagHtml);
    });
  }

  function handleProxy(req, res, url) {
    const headers = { ...req.headers, host: target.host };
    headers['accept-encoding'] = 'identity'; // so we can inject into HTML
    if (headers.origin) headers.origin = target.origin;
    if (headers.referer) headers.referer = headers.referer.replace(/^https?:\/\/[^/]+/, target.origin);
    const lib = target.protocol === 'https:' ? 'https' : 'http';
    import(`node:${lib}`).then(({ request }) => {
      const upstream = request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          method: req.method,
          path: url.pathname + url.search,
          headers,
        },
        (up) => {
          const h = { ...up.headers };
          delete h['content-security-policy'];
          delete h['content-security-policy-report-only'];
          delete h['x-frame-options'];
          if (h.location) h.location = h.location.replace(target.origin, '');
          const type = String(h['content-type'] || '');
          if (type.includes('text/html') && !h['content-encoding']) {
            const chunks = [];
            up.on('data', (c) => chunks.push(c));
            up.on('end', () => {
              const html = injectTag(Buffer.concat(chunks).toString('utf8'), injectTagHtml);
              delete h['content-length'];
              delete h['etag'];
              h['cache-control'] = 'no-store';
              res.writeHead(up.statusCode, h);
              res.end(html);
            });
          } else {
            res.writeHead(up.statusCode, h);
            up.pipe(res);
          }
        },
      );
      upstream.on('error', (e) => {
        res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          injectTag(
            `<!doctype html><html><head><title>vibe-voice: app not reachable</title></head><body style="font:16px system-ui;padding:2em">` +
              `<h2>Can't reach your app at ${target.href}</h2><p>${String(e.message)}</p>` +
              `<p>Start your dev server, then reload. You can still press space and talk.</p></body></html>`,
            injectTagHtml,
          ),
        );
      });
      req.pipe(upstream);
    });
  }

  // Say once per device that it connected, so "the link does nothing" can be
  // told apart from "the page loaded but something failed".
  const seen = new Set();
  function noteClient(req) {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const ua = String(req.headers['user-agent'] || '');
    const id = ip + '|' + ua;
    if (seen.has(id) || !/Mozilla/.test(ua)) return;
    seen.add(id);
    const what = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android phone' : 'browser';
    console.log(`[vibe-voice] ${what} connected from ${ip}`);
  }

  const server = http.createServer((req, res) => {
    noteClient(req);
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith(PREFIX + '/')) {
      handleVibe(req, res, url).catch((e) => {
        if (!res.headersSent) sendJson(res, 500, { error: String(e.message || e) });
      });
      return;
    }
    if (video) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(injectTag(PLAYER_HTML, injectTagHtml));
    } else if (screen) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(injectTag(VIEWER_HTML, injectTagHtml));
    } else if (target) handleProxy(req, res, url);
    else handleStatic(req, res, url);
  });

  // WebSocket upgrades (hot reload for Vite, Next, etc.) go straight through.
  server.on('upgrade', (req, socket, head) => {
    if (!target || screen || video) return socket.destroy();
    const port = target.port || (target.protocol === 'https:' ? 443 : 80);
    const up = net.connect(port, target.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        let v = req.rawHeaders[i + 1];
        if (k.toLowerCase() === 'host') v = target.host;
        if (k.toLowerCase() === 'origin') v = target.origin;
        lines.push(`${k}: ${v}`);
      }
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  server.setStatus = setStatus;
  server.store = store;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 4400, opts.host ?? '0.0.0.0', () => resolve(server));
  });
}
