# vibe-voice

Say **"vibe test"** to your coding agent. Use your app. When something's off, press
**space** (or tap 🎤 on your phone), say what's wrong, press space again. The agent gets
your words **plus the last ~30 seconds of screenshots** (one every 5 seconds, not just the
last frame) and any console errors. It fixes the code, your page reloads by itself, and you
keep going. Rinse and repeat.

```
 you ──use app──▶ overlay screenshots every 5s
  │                       │
  └─ space, talk ─────────┴──▶ .vibe-voice/rounds/0001/{feedback.md, shot-*.jpg}
                                        │
                           agent: vibe-voice wait ──▶ reads words + screenshots, fixes code
                                        │
                           agent: vibe-voice fixed "…" ──▶ your page reloads ──▶ repeat
```

## Install

```bash
cd ~/src/vibe-voice
npm install
npm link                    # puts `vibe-voice` on your PATH
vibe-voice install-skill    # installs the "vibe test" skill into ~/.claude/skills
```

Then in Claude Code, in any project: **"vibe test"**. The skill starts your dev server,
starts vibe-voice in front of it, gives you the URL, and runs the loop.

## Use it by hand

```bash
vibe-voice start --target http://localhost:5173   # proxy your dev server (hot reload still works)
vibe-voice start --dir ./public                   # or serve a static folder
```

Open `http://localhost:4400/` (or the Phone URL it prints). In another terminal, or from
your agent:

```bash
vibe-voice wait                          # blocks until you send feedback, prints it
vibe-voice fixed "Button is blue now"    # browser shows this and reloads
```

Options for `start`: `--port 4400`, `--key Space` (use `Backquote` if your app needs
space, e.g. a game), `--interval 5` seconds between screenshots, `--keep 12` screenshots
kept, `--send 6` sent by default (you can tap thumbnails to add or drop some).

## In the browser

- A small **REC** pill sits in the corner while it records.
- **Space** pauses: you see a filmstrip of the recent screenshots (▶ replay flips through
  them like a video), and speech recognition starts. Talk. **Space** again sends,
  **Esc** cancels. Space inside a text field types a space as usual.
- After sending you can keep testing; more feedback queues up and the agent takes it in
  order.

## Phones

Open the Phone URL on the same wifi and tap **🎤 Talk**. Browsers only allow the
microphone on https or localhost, so over plain `http://192.168…` tap the text box and use
your keyboard's dictation button instead (works on iOS and Android). For in-page voice on a
phone, put it behind https, e.g. `tailscale serve 4400` or a tunnel.

## How it works

- `src/server.js` is a reverse proxy (or static server) that injects a script into every
  HTML page and passes WebSockets through, so Vite/Next hot reload keeps working.
- `src/overlay.js` renders screenshots from the DOM with
  [modern-screenshot](https://github.com/qq15725/modern-screenshot), cropped to what you
  can see, and uses the browser's Web Speech API for voice.
- Each send becomes a folder in `.vibe-voice/rounds/` (git-ignored) with `feedback.md`,
  `feedback.json` and the screenshots. `vibe-voice wait` long-polls the server for the
  next one.

Limits: screenshots are drawn from the DOM, so WebGL canvases need
`preserveDrawingBuffer: true` to show up, and cross-origin images without CORS may be blank.
