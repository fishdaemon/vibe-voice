// Desktop capture for `vibe-voice start --screen`: grabs the computer's screen
// with whatever screenshot tool the machine has, on demand, so a phone can
// watch it like a video and the frames can be sent along with feedback.

import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';

function onPath(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Pick a screenshot command: an array of argv with {out} for the file. */
export function findCaptureCommand(env = process.env) {
  if (env.VIBE_VOICE_CAPTURE_CMD) return env.VIBE_VOICE_CAPTURE_CMD.split(' ');
  if (process.platform === 'darwin') return ['screencapture', '-x', '-t', 'png', '{out}'];
  const wayland = !!env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland';
  const candidates = [];
  if (wayland) {
    candidates.push(['grim', '{out}'], ['spectacle', '-b', '-n', '-f', '-o', '{out}'], ['gnome-screenshot', '-f', '{out}']);
  }
  candidates.push(
    ['maim', '{out}'],
    ['scrot', '-o', '{out}'],
    ['import', '-silent', '-window', 'root', '{out}'],
    ['gnome-screenshot', '-f', '{out}'],
    ['spectacle', '-b', '-n', '-f', '-o', '{out}'],
    ['ffmpeg', '-loglevel', 'error', '-y', '-f', 'x11grab', '-i', env.DISPLAY || ':0', '-frames:v', '1', '{out}'],
  );
  return candidates.find((c) => onPath(c[0])) || null;
}

export class ScreenGrabber {
  constructor(dataDir, cmd = findCaptureCommand()) {
    this.cmd = cmd;
    this.file = path.join(dataDir, 'screen.png');
    this.tmp = path.join(dataDir, 'screen.tmp.png');
    this.at = 0;
    this.pending = null;
    this.lastError = null;
  }

  /** Path of a frame no older than maxAgeMs, capturing a new one if needed. */
  latest(maxAgeMs = 700) {
    if (Date.now() - this.at < maxAgeMs && fs.existsSync(this.file)) return Promise.resolve(this.file);
    if (this.pending) return this.pending;
    if (!this.cmd) return Promise.reject(new Error('no screenshot tool found (install grim, maim, scrot or imagemagick)'));
    const [bin, ...args] = this.cmd.map((a) => a.replace('{out}', this.tmp));
    this.pending = new Promise((resolve, reject) => {
      execFile(bin, args, { timeout: 8000 }, (err, _out, stderr) => {
        this.pending = null;
        if (err || !fs.existsSync(this.tmp)) {
          this.lastError = String(stderr || err?.message || 'no file written').trim().slice(0, 300);
          return reject(new Error(this.lastError));
        }
        fs.renameSync(this.tmp, this.file);
        this.at = Date.now();
        this.lastError = null;
        resolve(this.file);
      });
    });
    return this.pending;
  }
}

export const VIEWER_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vibe-voice: screen</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; }
  #screen { width: 100vw; height: 100vh; object-fit: contain; display: block; }
  #msg { position: fixed; left: 0; right: 0; top: 40%; text-align: center; color: #aaa; font: 15px system-ui; padding: 0 20px; }
</style></head>
<body>
<img id="screen" alt="">
<div id="msg">Connecting to the screen…</div>
<script>
  const img = document.getElementById('screen'), msg = document.getElementById('msg');
  async function tick() {
    if (!window.__vibePaused && !document.hidden) {
      try {
        const r = await fetch('/__vibe/screen/latest?t=' + Date.now());
        if (!r.ok) throw new Error((await r.json()).error);
        const url = URL.createObjectURL(await r.blob());
        const old = img.src;
        img.src = url;
        if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
        msg.textContent = '';
      } catch (e) {
        msg.textContent = 'No picture of the screen: ' + e.message;
      }
    }
    setTimeout(tick, 1000);
  }
  tick();
</script>
</body></html>`;
