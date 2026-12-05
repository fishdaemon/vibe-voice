// The page for `vibe-voice show`: plays the recording Claude made of the app.
// It has its own controls (play/pause, back and forward 10 s, a seek bar, sound).
// Pausing is just pausing; the Talk button (or space) pauses and opens the feedback
// panel with frames from the seconds before that moment, which you can draw on.
export const PLAYER_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vibe test</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; color: #aaa; font: 15px system-ui; overflow: hidden; }
  #v { width: 100vw; height: 100vh; object-fit: contain; display: block; background: #000; }
  #msg { position: fixed; left: 0; right: 0; top: 42%; text-align: center; padding: 0 24px; pointer-events: none; }
  #bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; align-items: center; gap: 6px;
         padding: 8px 10px 10px 10px; background: linear-gradient(transparent, rgba(0,0,0,.75)); }
  #bar button { border: 0; border-radius: 999px; background: rgba(255,255,255,.92); color: #000;
                font: 600 14px system-ui; padding: 8px 12px; min-width: 44px; touch-action: manipulation; flex: none; }
  #bar button:active { transform: scale(.95); }
  #seek { flex: 1; min-width: 60px; accent-color: #0a84ff; height: 28px; }
  #time { color: #fff; font: 12px ui-monospace, monospace; white-space: nowrap; flex: none; }
  #snd.ask { background: #ffd60a; animation: nudge 1.2s ease-in-out 3; }
  @keyframes nudge { 50% { transform: scale(1.12); } }
  #snd.on { background: rgba(255,255,255,.35); color: #fff; }
</style></head>
<body>
<video id="v" playsinline muted autoplay preload="auto"></video>
<div id="msg">Loading the recording…</div>
<div id="bar">
  <button id="back" title="Back 10 s (←)">⏪ 10</button>
  <button id="pp" title="Play / pause (K)">⏸</button>
  <button id="fwd" title="Forward 10 s (→)">10 ⏩</button>
  <input id="seek" type="range" min="0" max="1000" value="0" step="1">
  <span id="time">0:00 / 0:00</span>
  <button id="snd" title="Sound (M)">🔇 Sound</button>
</div>
<script>
  const $ = (id) => document.getElementById(id);
  const v = $('v'), msg = $('msg'), pp = $('pp'), seek = $('seek'), time = $('time'), snd = $('snd');
  v.src = '/__vibe/video?t=' + Date.now();
  v.addEventListener('loadeddata', () => { msg.textContent = ''; });
  v.addEventListener('error', () => { msg.textContent = 'No recording yet. Claude is still making one; this page reloads when it is ready.'; });
  v.addEventListener('ended', () => { msg.textContent = ''; });

  const mmss = (t) => { t = Math.max(0, t || 0); return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'); };
  const toggle = () => { if (v.paused || v.ended) v.play().catch(() => {}); else v.pause(); };
  const jump = (d) => { v.currentTime = Math.min(Math.max(0, v.currentTime + d), (v.duration || 0) - 0.1); };
  const showPlay = () => { pp.textContent = v.paused ? '▶' : '⏸'; };
  // Browsers often only autoplay muted videos. Once sound has been turned on it is remembered and
  // tried again after each reload; if the browser refuses, the Sound button asks for a tap.
  const showSnd = () => {
    snd.textContent = v.muted ? '🔇 Tap for sound' : '🔊';
    snd.classList.toggle('on', !v.muted);
    if (!v.muted) snd.classList.remove('ask');
  };
  const wantSound = () => { try { return localStorage.getItem('vibe-sound') === '1'; } catch { return false; } };
  const keepSound = (on) => { try { localStorage.setItem('vibe-sound', on ? '1' : '0'); } catch {} };
  if (wantSound()) {
    v.muted = false;
    v.play().catch(() => { v.muted = true; snd.classList.add('ask'); v.play().catch(() => {}); });
  }
  let dragging = false;
  const showTime = () => {
    time.textContent = mmss(v.currentTime) + ' / ' + mmss(v.duration);
    if (!dragging && v.duration) seek.value = Math.round((v.currentTime / v.duration) * 1000);
  };

  pp.onclick = toggle;
  $('back').onclick = () => jump(-10);
  $('fwd').onclick = () => jump(10);
  snd.onclick = () => {
    v.muted = !v.muted;
    keepSound(!v.muted);
    if (!v.muted) { v.volume = 1; if (v.paused) v.play().catch(() => {}); }
  };
  v.addEventListener('click', toggle);
  seek.addEventListener('input', () => {
    dragging = true;
    if (v.duration) { v.currentTime = (seek.value / 1000) * v.duration; time.textContent = mmss(v.currentTime) + ' / ' + mmss(v.duration); }
  });
  seek.addEventListener('change', () => { dragging = false; });
  for (const e of ['play', 'pause', 'ended']) v.addEventListener(e, showPlay);
  for (const e of ['timeupdate', 'durationchange', 'seeked']) v.addEventListener(e, showTime);
  v.addEventListener('volumechange', showSnd);
  showSnd();
  window.addEventListener('keydown', (e) => {
    if (window.__vibePaused || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); jump(-5); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); jump(5); }
    else if (e.key === 'k' || e.key === 'K') toggle();
    else if (e.key === 'm' || e.key === 'M') snd.onclick();
  });
</script>
</body></html>`;
