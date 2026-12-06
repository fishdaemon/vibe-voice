// vibe-voice overlay. Injected into every HTML page of your app by the vibe-voice server.
//
// - Takes a screenshot of the visible page every few seconds and keeps the last few.
// - Space (or the mic button on a phone) pauses and listens. Say what's wrong.
// - Space again (or Send) ships your words + the recent screenshots to the coding agent.
// - When the agent says it's fixed, the page reloads and recording starts again.
(() => {
  if (window.top !== window) return; // only the top page, not iframes
  if (window.__vibeVoiceLoaded) return;
  window.__vibeVoiceLoaded = true;

  const cfg = Object.assign({ interval: 5000, keep: 12, send: 6, key: 'Space' }, window.__VIBE_VOICE__ || {});
  const API = '/__vibe';
  const loadedAt = Date.now();
  const errors = window.__VIBE_ERRORS__ || (window.__VIBE_ERRORS__ = []);

  /** @type {{at:number,url:string,dataUrl:string,paused?:boolean,selected?:boolean}[]} */
  let shots = [];
  let mode = 'recording'; // recording | paused | sending
  let timer = null;
  let capturing = null;
  let lastStatus = null;

  // ---------- UI ----------
  const host = document.createElement('div');
  host.id = '__vibe_voice__';
  host.setAttribute('data-vibe-voice', '');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;inset:auto 0 0 auto;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .pill { position: fixed; right: 14px; bottom: 14px; display: flex; align-items: center; gap: 8px;
    background: rgba(20,20,24,.88); color: #fff; border-radius: 999px; padding: 6px 6px 6px 12px;
    font-size: 13px; box-shadow: 0 4px 18px rgba(0,0,0,.3); backdrop-filter: blur(6px); user-select: none;
    max-width: calc(100vw - 28px); }
  .pill.top { top: 14px; bottom: auto; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #ff3b30; flex: none; animation: blink 1.4s infinite; }
  .dot.off { background: #8e8e93; animation: none; }
  .dot.work { background: #ffcc00; }
  @keyframes blink { 50% { opacity: .25; } }
  .label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mic { border: 0; border-radius: 999px; background: #fff; color: #111; font-weight: 600; font-size: 13px;
    padding: 8px 12px; cursor: pointer; flex: none; touch-action: manipulation; }
  .mic:active { transform: scale(.96); }
  .hide { display: none !important; }
  .panel { position: fixed; right: 14px; bottom: 14px; width: min(520px, calc(100vw - 28px));
    max-height: calc(100vh - 28px); overflow: auto; background: #16161a; color: #f2f2f7; border-radius: 16px;
    box-shadow: 0 10px 40px rgba(0,0,0,.45); padding: 14px; font-size: 14px; }
  @media (max-width: 600px) { .panel { right: 0; left: 0; bottom: 0; width: 100vw; border-radius: 16px 16px 0 0; max-height: 85vh; } }
  .head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
  .head b { flex: 1; font-size: 15px; }
  .x { background: none; border: 0; color: #aaa; font-size: 20px; cursor: pointer; padding: 0 4px; }
  .viewer { position: relative; background: #000; border-radius: 10px; overflow: hidden; height: min(42vh, 320px); display:flex; align-items:center; justify-content:center; }
  .viewer img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; user-select: none; -webkit-user-drag: none; pointer-events: none; }
  .viewer { user-select: none; -webkit-user-select: none; }
  .viewer .ts { position: absolute; left: 8px; top: 6px; font-size: 11px; background: rgba(0,0,0,.6); padding: 2px 6px; border-radius: 6px; }
  .viewer .ink { position: absolute; touch-action: none; cursor: crosshair; }
  .viewer .undo { position: absolute; right: 8px; bottom: 6px; border: 0; border-radius: 6px; background: rgba(255,255,255,.9); font-size: 12px; padding: 3px 8px; cursor: pointer; }
  .viewer .play { position: absolute; right: 8px; top: 6px; border: 0; border-radius: 6px; background: rgba(255,255,255,.9); font-size: 12px; padding: 3px 8px; cursor: pointer; }
  .strip { display: flex; gap: 6px; overflow-x: auto; padding: 8px 0 4px; }
  .thumb { position: relative; flex: none; width: 72px; height: 48px; border-radius: 6px; overflow: hidden; cursor: pointer;
    border: 2px solid transparent; opacity: .45; background: #000; }
  .thumb.sel { opacity: 1; border-color: #0a84ff; }
  .thumb.cur { outline: 2px solid #fff; outline-offset: 1px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .hint { color: #8e8e93; font-size: 12px; margin: 2px 0 8px; }
  textarea { width: 100%; min-height: 84px; resize: vertical; border-radius: 10px; border: 1px solid #3a3a3c; background: #000;
    color: #fff; padding: 10px; font-size: 16px; line-height: 1.35; }
  .listen { display: flex; align-items: center; gap: 8px; margin: 8px 0; font-size: 13px; color: #ffd60a; min-height: 18px; }
  .lstat { flex: 1; }
  .listen button { flex: none; border: 0; border-radius: 8px; padding: 7px 10px; font-size: 13px; font-weight: 600;
    background: #2c2c2e; color: #fff; cursor: pointer; touch-action: manipulation; }
  .listen .lmic.on { background: #ff453a; }
  .frames { color: #8e8e93; font-size: 12px; min-height: 14px; }
  .row { display: flex; gap: 8px; margin-top: 10px; }
  .row button { flex: 1; border: 0; border-radius: 10px; padding: 12px; font-size: 15px; font-weight: 600; cursor: pointer; touch-action: manipulation; }
  .send { background: #0a84ff; color: #fff; }
  .ghost { background: #2c2c2e; color: #fff; }
  .toast { position: fixed; left: 50%; top: 16px; transform: translateX(-50%); background: #30d158; color: #000; font-weight: 600;
    padding: 10px 16px; border-radius: 12px; font-size: 14px; box-shadow: 0 6px 24px rgba(0,0,0,.3); max-width: calc(100vw - 32px); }
</style>
<div class="pill" part="pill">
  <span class="dot"></span><span class="label">REC</span>
  <button class="mic" title="Pause and talk">🎤 Talk</button>
</div>
<div class="panel hide">
  <div class="head"><b>What's wrong?</b><button class="x" title="Cancel (Esc)">✕</button></div>
  <div class="viewer"><img alt="" draggable="false"><canvas class="ink"></canvas><span class="ts"></span><button class="play">▶ replay</button><button class="undo hide">↶ undo</button></div>
  <div class="strip"></div>
  <div class="hint">Draw on the picture to point at things. Tap screenshots to include or leave out; highlighted ones are sent.</div>
  <div class="frames"></div>
  <div class="listen"><span class="lstat"></span><button class="lmic" title="Turn the mic on or off">🎤</button><button class="lclear" title="Remove the text">Clear</button></div>
  <textarea placeholder="Say it, or type it…"></textarea>
  <div class="row"><button class="ghost cancel">Keep testing</button><button class="send">Send ⏎</button></div>
</div>
<div class="toast hide"></div>`;

  const $ = (s) => root.querySelector(s);
  const pill = $('.pill');
  const dot = $('.dot');
  const label = $('.label');
  const micBtn = $('.mic');
  const panel = $('.panel');
  const viewerImg = $('.viewer img');
  const viewerTs = $('.viewer .ts');
  const playBtn = $('.viewer .play');
  const ink = $('.viewer .ink');
  const undoBtn = $('.viewer .undo');
  const strip = $('.strip');
  const listenEl = $('.lstat');
  const framesEl = $('.frames');
  const lmicBtn = $('.lmic');
  const lclearBtn = $('.lclear');
  const textEl = $('textarea');
  const toastEl = $('.toast');

  const keyName = cfg.key === 'Space' ? 'Space' : cfg.key;
  const isTouch = matchMedia('(pointer: coarse)').matches;
  micBtn.textContent = isTouch ? '🎤 Talk' : `🎤 Talk (${keyName})`;

  function mount() {
    if (!document.body) return requestAnimationFrame(mount);
    document.body.appendChild(host);
    if (cfg.video) pill.classList.add('top'); // the player's controls run along the bottom
  }
  mount();

  function setPill(state, text) {
    dot.className = 'dot' + (state === 'rec' ? '' : state === 'work' ? ' work' : ' off');
    label.textContent = text;
  }

  function toast(text, ms = 2500) {
    toastEl.textContent = text;
    toastEl.classList.remove('hide');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.add('hide'), ms);
  }

  // ---------- screenshots ----------
  function captureScale() {
    const dpr = window.devicePixelRatio || 1;
    return Math.max(0.5, Math.min(dpr, 1440 / Math.max(1, innerWidth)));
  }

  // Like the browser does: the html background if set, else the body's, else white.
  function pageBackground() {
    const clear = (c) => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
    const h = getComputedStyle(document.documentElement).backgroundColor;
    if (!clear(h)) return h;
    const b = document.body && getComputedStyle(document.body).backgroundColor;
    return clear(b) ? '#fff' : b;
  }

  // Screen mode: the frame is the computer's desktop, fetched from the server.
  async function captureScreen(paused) {
    try {
      const r = await fetch(API + '/screen/latest?t=' + Date.now());
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const bmp = await createImageBitmap(await r.blob());
      const scale = Math.min(1, 1600 / bmp.width);
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const shot = { at: Date.now(), url: 'desktop', dataUrl: c.toDataURL('image/jpeg', 0.8), paused };
      shots.push(shot);
      if (shots.length > cfg.keep + 1) shots = shots.slice(-(cfg.keep + 1));
      return shot;
    } catch (e) {
      console.warn('[vibe-voice] screen frame failed', e);
      return null;
    }
  }

  // Video mode: frames come out of the recording, from the seconds before the pause.
  function grabVideo(el, time, paused) {
    const scale = Math.min(1, 1280 / (el.videoWidth || 1280));
    const c = document.createElement('canvas');
    c.width = Math.round((el.videoWidth || 1280) * scale);
    c.height = Math.round((el.videoHeight || 720) * scale);
    c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
    return { at: Date.now(), url: 'video', videoTime: Math.round(time * 10) / 10, dataUrl: c.toDataURL('image/jpeg', 0.8), paused };
  }

  async function videoFrames(v, t) {
    const step = cfg.interval / 1000;
    const times = [];
    for (let i = cfg.send - 1; i >= 1; i--) if (t - i * step >= 0) times.push(t - i * step);
    const out = [];
    if (times.length) {
      const h = document.createElement('video');
      h.muted = true;
      h.playsInline = true;
      h.preload = 'auto';
      h.src = v.currentSrc || v.src;
      await new Promise((r) => {
        h.addEventListener('loadeddata', r, { once: true });
        h.addEventListener('error', r, { once: true });
        setTimeout(r, 5000);
      });
      for (const x of times) {
        await new Promise((r) => {
          h.addEventListener('seeked', r, { once: true });
          setTimeout(r, 2500);
          h.currentTime = x;
        });
        try {
          if (h.readyState >= 2) out.push(grabVideo(h, x, false));
        } catch (e) {
          console.warn('[vibe-voice] frame at', x, 'failed', e);
        }
      }
      h.removeAttribute('src');
      h.load();
    }
    try {
      out.push(grabVideo(v, t, true));
    } catch (e) {
      console.warn('[vibe-voice] pause frame failed', e);
    }
    return out;
  }

  const mainVideo = () => document.getElementById('v');

  async function capture(paused = false) {
    if (cfg.video) return null;
    if (cfg.screen) return captureScreen(paused);
    if (capturing) return capturing;
    const lib = window.modernScreenshot;
    if (!lib) return null;
    capturing = (async () => {
      try {
        const scale = captureScale();
        const full = await lib.domToCanvas(document.documentElement, {
          scale,
          filter: (node) => node !== host,
          backgroundColor: pageBackground(),
          timeout: 4000,
        });
        // Crop to what the user can actually see right now.
        const vw = innerWidth, vh = innerHeight;
        const out = document.createElement('canvas');
        out.width = Math.round(vw * scale);
        out.height = Math.round(vh * scale);
        const ctx = out.getContext('2d');
        ctx.fillStyle = pageBackground();
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(full, Math.round(scrollX * scale), Math.round(scrollY * scale), out.width, out.height, 0, 0, out.width, out.height);
        const shot = { at: Date.now(), url: location.href, dataUrl: out.toDataURL('image/jpeg', 0.8), paused };
        shots.push(shot);
        if (shots.length > cfg.keep + 1) shots = shots.slice(-(cfg.keep + 1));
        return shot;
      } catch (e) {
        console.warn('[vibe-voice] screenshot failed', e);
        return null;
      } finally {
        capturing = null;
      }
    })();
    return capturing;
  }

  function startRecording() {
    mode = 'recording';
    stopTimer();
    if (cfg.video) {
      const v = mainVideo();
      if (v && v.paused && !v.ended && v.readyState >= 2) v.play().catch(() => {});
      renderPill();
      return;
    }
    const tick = () => {
      if (mode === 'recording' && !document.hidden) capture();
    };
    setTimeout(tick, 800); // first frame shortly after load
    timer = setInterval(tick, cfg.interval);
    renderPill();
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function renderPill() {
    if (lastStatus && lastStatus.state === 'stopped') {
      setPill('off', 'vibe test ended');
    } else if (lastStatus && lastStatus.state === 'working') {
      setPill('work', 'Claude is fixing it…');
    } else if (lastStatus && lastStatus.state === 'sent') {
      setPill('work', 'Sent. Waiting for Claude…');
    } else if (mode === 'recording') {
      if (cfg.video) setPill('off', isTouch ? 'Talk to give feedback' : `${keyName} to talk`);
      else setPill('rec', isTouch ? 'REC' : `REC · ${keyName} to talk`);
    } else {
      setPill('off', 'Paused');
    }
  }

  // ---------- pause / talk ----------
  let current = -1;
  let framesReady = Promise.resolve();
  let pausedAt = null;
  window.__vibeTalk = () => pause();
  function renderStrip() {
    strip.innerHTML = '';
    shots.forEach((s, i) => {
      const d = document.createElement('div');
      d.className = 'thumb' + (s.selected ? ' sel' : '') + (i === current ? ' cur' : '');
      d.title = new Date(s.at).toLocaleTimeString() + (s.paused ? ' (pause)' : '');
      const img = document.createElement('img');
      img.src = s.dataUrl;
      d.appendChild(img);
      d.onclick = () => {
        if (current === i) s.selected = !s.selected;
        show(i);
      };
      strip.appendChild(d);
    });
  }

  function show(i) {
    current = i;
    const s = shots[i];
    if (s) {
      viewerImg.src = s.dataUrl;
      const secsAgo = Math.round((Date.now() - s.at) / 1000);
      const when = s.videoTime != null ? `video ${Math.floor(s.videoTime / 60)}:${String(Math.floor(s.videoTime % 60)).padStart(2, '0')}` : `${secsAgo}s ago`;
      viewerTs.textContent = `${i + 1}/${shots.length} · ${when}${s.paused ? ' · pause' : ''}${s.selected ? '' : ' · not sent'}`;
    }
    layoutInk();
    renderStrip();
    const el = strip.children[i];
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------- drawing on a frame ----------
  // Strokes are kept per frame in 0..1 coordinates and burned into the picture on send.
  const INK = '#ff2d55';
  function layoutInk() {
    const s = shots[current];
    if (!viewerImg.naturalWidth || !s) { ink.width = ink.height = 0; undoBtn.classList.add('hide'); return; }
    const dpr = window.devicePixelRatio || 1;
    ink.style.left = viewerImg.offsetLeft + 'px';
    ink.style.top = viewerImg.offsetTop + 'px';
    ink.style.width = viewerImg.offsetWidth + 'px';
    ink.style.height = viewerImg.offsetHeight + 'px';
    ink.width = Math.round(viewerImg.offsetWidth * dpr);
    ink.height = Math.round(viewerImg.offsetHeight * dpr);
    const ictx = ink.getContext('2d');
    ictx.clearRect(0, 0, ink.width, ink.height);
    drawStrokes(ictx, s.strokes || [], ink.width, ink.height);
    undoBtn.classList.toggle('hide', !(s.strokes && s.strokes.length));
  }
  function drawStrokes(ctx, strokes, w, h) {
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.lineWidth = Math.max(3, w * 0.008);
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const st of strokes) {
      if (st.length === 1) {
        ctx.beginPath();
        ctx.arc(st[0][0] * w, st[0][1] * h, ctx.lineWidth, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      st.forEach(([x, y], k) => (k ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
      ctx.stroke();
    }
  }
  viewerImg.addEventListener('load', layoutInk);
  window.addEventListener('resize', () => { if (mode === 'paused') layoutInk(); });
  let stroke = null;
  const inkPoint = (e) => {
    const r = ink.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  ink.addEventListener('pointerdown', (e) => {
    const s = shots[current];
    if (!s) return;
    e.preventDefault();
    ink.setPointerCapture(e.pointerId);
    if (playTimer) playBtn.onclick();
    stroke = [inkPoint(e)];
    (s.strokes || (s.strokes = [])).push(stroke);
    if (!s.selected) { s.selected = true; show(current); }
    layoutInk();
  });
  ink.addEventListener('pointermove', (e) => {
    if (!stroke) return;
    e.preventDefault();
    stroke.push(inkPoint(e));
    layoutInk();
  });
  const endStroke = () => { stroke = null; };
  ink.addEventListener('pointerup', endStroke);
  ink.addEventListener('pointercancel', endStroke);
  undoBtn.onclick = () => {
    const s = shots[current];
    if (s && s.strokes) s.strokes.pop();
    show(current);
  };
  // The frame with its drawing burned in, as a JPEG data URL.
  async function inked(s) {
    if (!s.strokes || !s.strokes.length) return s.dataUrl;
    const img = new Image();
    img.src = s.dataUrl;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    drawStrokes(ctx, s.strokes, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  let playTimer = null;
  playBtn.onclick = () => {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      playBtn.textContent = '▶ replay';
      return;
    }
    let i = 0;
    playBtn.textContent = '■ stop';
    show(i);
    playTimer = setInterval(() => {
      i++;
      if (i >= shots.length) {
        clearInterval(playTimer);
        playTimer = null;
        playBtn.textContent = '▶ replay';
        return;
      }
      show(i);
    }, 600);
  };

  async function pause() {
    if (mode !== 'recording') return;
    mode = 'paused';
    window.__vibePaused = true;
    stopTimer();
    setPill('off', 'Paused');
    pill.classList.add('hide');
    panel.classList.remove('hide');
    textEl.value = '';
    // Listen right away, inside the tap, so nothing said is lost. The frames are
    // collected alongside; Send waits for them if they are not done yet.
    startListening();
    if (cfg.video) $('.hint').textContent = 'Draw on the picture to point at things. Say it here, or go back to Claude and say it there: it knows where you paused.';
    framesEl.textContent = cfg.video ? 'Getting the frames before this moment…' : 'Taking a screenshot…';
    framesReady = (async () => {
      if (cfg.video) {
        const v = mainVideo();
        v.pause();
        pausedAt = v.currentTime;
        shots = await videoFrames(v, pausedAt);
        // Tell the server where we paused, so feedback given in chat can use it too.
        fetch(API + '/pause', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ videoTime: pausedAt, shots, userAgent: navigator.userAgent }),
        }).catch(() => {});
      } else await capture(true);
      // Select the most recent N frames (the pause frame is the newest).
      shots.forEach((s, i) => (s.selected = i >= shots.length - cfg.send));
      framesEl.textContent = '';
      if (mode === 'paused') show(shots.length - 1);
    })().catch((e) => {
      framesEl.textContent = 'Could not get the pictures: ' + e.message;
    });
  }

  function resume() {
    window.__vibePaused = false;
    stopListening();
    if (playTimer) playBtn.onclick();
    panel.classList.add('hide');
    pill.classList.remove('hide');
    startRecording();
  }

  async function send() {
    if (mode !== 'paused') return;
    stopListening();
    mode = 'sending';
    listenEl.textContent = 'Sending…';
    await framesReady;
    const chosen = shots.filter((s) => s.selected);
    const body = {
      text: textEl.value.trim(),
      url: location.href,
      videoTime: cfg.video ? pausedAt : undefined,
      viewport: { width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1, mobile: isTouch },
      userAgent: navigator.userAgent,
      errors: errors.slice(-30),
      shots: await Promise.all(chosen.map(async (s) => ({ at: s.at, url: s.url, dataUrl: await inked(s), paused: !!s.paused, videoTime: s.videoTime, drawn: !!(s.strokes && s.strokes.length) }))),
    };
    try {
      const r = await fetch(API + '/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const { round } = await r.json();
      toast(cfg.video ? `Sent (${chosen.length} frames). Claude is on it.` : `Sent round ${round} (${chosen.length} screenshots). Keep testing while Claude works.`);
      shots = []; // the next round starts fresh
      errors.length = 0;
      mode = 'paused';
      resume();
    } catch (e) {
      listenEl.textContent = 'Could not send: ' + e.message + '. Is vibe-voice still running?';
      mode = 'paused';
    }
  }

  // ---------- speech ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  let listening = false;
  let baseText = '';
  let skip = 0; // results before this index were cleared by the user
  let heard = 0; // how many results this stretch of listening has produced

  function startListening() {
    if (!SR) {
      listenEl.textContent = isTouch
        ? 'Tap the box and use your keyboard’s mic to dictate.'
        : 'Speech recognition is not available in this browser. Type instead.';
      textEl.focus();
      return;
    }
    if (!window.isSecureContext) {
      listenEl.textContent = 'Microphone needs https or localhost. Type, or use your keyboard’s mic to dictate.';
      return;
    }
    baseText = textEl.value ? textEl.value.trim() + ' ' : '';
    skip = 0;
    const mine = (rec = new SR());
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    listening = true;
    showMic();
    listenEl.textContent = isTouch ? '🎙 Listening… tap Send when done.' : `🎙 Listening… press ${keyName} to send, Esc to cancel.`;
    rec.onresult = (ev) => {
      // Results that arrive after the mic was turned off, or after the user
      // started editing, must not put text back.
      if (rec !== mine || !listening) return;
      heard = ev.results.length;
      let finalText = '';
      let interim = '';
      for (let i = skip; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      textEl.value = (baseText + finalText + interim).replace(/\s+/g, ' ').trimStart();
    };
    rec.onerror = (ev) => {
      if (rec !== mine) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        listening = false;
        showMic();
        listenEl.textContent = 'Microphone blocked. Type instead, or allow the mic and tap 🎤.';
      } else if (ev.error === 'no-speech' || ev.error === 'aborted') {
        // Chrome gives up after a few silent seconds; onend restarts it.
      } else {
        listenEl.textContent = 'Speech error: ' + ev.error + '. You can type instead.';
      }
    };
    rec.onend = () => {
      if (rec === mine && listening && mode === 'paused') {
        baseText = textEl.value ? textEl.value.trim() + ' ' : '';
        skip = 0;
        heard = 0;
        try {
          rec.start();
        } catch {}
      }
    };
    try {
      rec.start();
    } catch (e) {
      listening = false;
      showMic();
      listenEl.textContent = 'Could not start the mic: ' + e.message;
    }
  }

  function stopListening() {
    listening = false;
    showMic();
    if (rec) {
      const old = rec;
      rec = null;
      try {
        old.abort(); // not stop(): stop() still delivers one last result
      } catch {}
    }
  }

  function showMic() {
    lmicBtn.classList.toggle('on', listening);
    lmicBtn.textContent = listening ? '🎤 on' : '🎤 off';
    lmicBtn.style.display = SR && window.isSecureContext ? '' : 'none';
  }
  showMic();

  // The user owns the text box: as soon as they touch it, dictation stops writing
  // into it, so what they delete stays deleted. 🎤 turns dictation back on, and it
  // then adds to whatever is in the box.
  function userEdits() {
    if (!listening) return;
    stopListening();
    listenEl.textContent = 'Mic off while you edit. Tap 🎤 to keep talking.';
  }
  textEl.addEventListener('pointerdown', userEdits);
  textEl.addEventListener('beforeinput', userEdits);
  textEl.addEventListener('input', userEdits);

  lmicBtn.onclick = () => {
    if (listening) {
      stopListening();
      listenEl.textContent = 'Mic off. Tap 🎤 to talk again.';
    } else startListening();
  };

  lclearBtn.onclick = () => {
    textEl.value = '';
    baseText = '';
    skip = heard; // drop what was already heard in this stretch of listening
  };

  textEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
    if (e.key === 'Escape') resume();
    e.stopPropagation();
  });

  // ---------- controls ----------
  micBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    pause();
  });
  $('.x').onclick = resume;
  $('.cancel').onclick = resume;
  $('.send').onclick = send;

  function isTyping(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (path.includes(textEl)) return true;
    const t = path[0];
    if (!t || !t.tagName) return false;
    if (t.isContentEditable) return true;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    if (t.tagName === 'INPUT') {
      const type = (t.type || 'text').toLowerCase();
      return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(type);
    }
    return false;
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (mode === 'paused' && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        resume();
        return;
      }
      if (e.code !== cfg.key && e.key !== cfg.key) return;
      if (isTyping(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (mode === 'recording') pause();
      else if (mode === 'paused') send();
    },
    true,
  );

  // ---------- status from the agent ----------
  function connect() {
    const es = new EventSource(API + '/events');
    es.onmessage = (ev) => {
      let s;
      try {
        s = JSON.parse(ev.data);
      } catch {
        return;
      }
      const fresh = s.at > loadedAt;
      lastStatus = s;
      if (s.state === 'fixed' && fresh) {
        lastStatus = null;
        toast('✅ ' + (s.message || 'Fixed') + ' Reloading…', 4000);
        if (mode === 'paused') return; // don't yank the page while the user is talking
        setTimeout(() => location.reload(), 1500);
        return;
      }
      if (s.state === 'recording' || s.state === 'fixed') lastStatus = null;
      if (s.state === 'working' && s.message && fresh) toast(s.message, 2500);
      if (mode !== 'paused') renderPill();
    };
  }
  connect();

  startRecording();
})();
