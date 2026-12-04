// The page for `vibe-voice show`: plays the recording Claude made of the app.
// Pausing it (tap the video, the Talk button, or space) opens the feedback panel
// with frames from the seconds before the pause.
export const PLAYER_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vibe test</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; color: #aaa; font: 15px system-ui; }
  #v { width: 100vw; height: 100vh; object-fit: contain; display: block; background: #000; }
  #msg { position: fixed; left: 0; right: 0; top: 42%; text-align: center; padding: 0 24px; pointer-events: none; }
</style></head>
<body>
<video id="v" playsinline muted autoplay controls preload="auto"></video>
<div id="msg">Loading the recording…</div>
<script>
  const v = document.getElementById('v'), msg = document.getElementById('msg');
  v.src = '/__vibe/video?t=' + Date.now();
  v.addEventListener('loadeddata', () => { msg.textContent = ''; });
  v.addEventListener('error', () => { msg.textContent = 'No recording yet. Claude is still making one; this page reloads when it is ready.'; });
  v.addEventListener('pause', () => { if (!v.ended && !v.seeking && window.__vibeTalk) window.__vibeTalk(); });
  v.addEventListener('ended', () => { msg.textContent = ''; });
</script>
</body></html>`;
