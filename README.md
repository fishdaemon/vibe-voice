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

Paste this to Claude Code on your computer:

> Install vibe-voice: follow INSTALL.md in https://github.com/fishdaemon/vibe-voice

Claude clones it, installs the command and the skill, then runs `vibe-voice doctor` and
either fixes what's missing (like installing Tailscale) or tells you the one thing only you
can do (log in to Tailscale, turn on HTTPS in its admin console).

By hand: `npm install && npm link && vibe-voice install-skill && vibe-voice doctor`.

Then in Claude Code, in any project: **"vibe test"**.

## Use it by hand

```bash
vibe-voice start --target http://localhost:5173   # proxy your dev server (hot reload still works)
vibe-voice start --dir ./public                   # or serve a static folder
```

```bash
vibe-voice start --screen                         # or record this computer's whole desktop
```

With `--screen` the link shows your desktop as live video (a new picture every second),
for native apps, containers with a GUI, or anything that isn't a web page. It uses the
screenshot tool your machine has: `grim` on Wayland, `maim`, `scrot` or ImageMagick on
X11, `screencapture` on a Mac.

Open `http://localhost:4400/` (or the Phone URL it prints). In another terminal, or from
your agent:

```bash
vibe-voice wait                          # blocks until you send feedback, prints it
vibe-voice fixed "Button is blue now"    # browser shows this and reloads
```

Options for `start`: `--port 4400`, `--tailscale`, `--public-url <url>`, `--key Space` (use `Backquote` if your app needs
space, e.g. a game), `--interval 5` seconds between screenshots, `--keep 12` screenshots
kept, `--send 6` sent by default (you can tap thumbnails to add or drop some).

## In the browser

- A small **REC** pill sits in the corner while it records.
- **Space** pauses: you see a filmstrip of the recent screenshots (▶ replay flips through
  them like a video), and speech recognition starts. Talk. **Space** again sends,
  **Esc** cancels. Space inside a text field types a space as usual.
- After sending you can keep testing; more feedback queues up and the agent takes it in
  order.

## On your phone, from anywhere (Tailscale)

Run Claude Code on your computer (or in a container on it), drive it from your phone with
Remote Control, and say "vibe test". Claude posts a link in the chat. Tap it: your app
opens in the phone's browser with a 🎤 Talk button. Nothing to install beyond Tailscale.

```bash
vibe-voice start --tailscale --target http://localhost:5173
#  Phone:  https://my-pc.tail1234.ts.net/   (https, the mic works)
```

`--tailscale` runs `tailscale serve --bg --https=443 4400`, so the app is on your tailnet
over https (browsers only allow the mic on https), and turns it off again when vibe-voice
stops. It needs HTTPS certificates enabled for your tailnet in the Tailscale admin console.

**In a container?** If Tailscale runs on the host, publish port 4400 from the container
and run on the host:

```bash
tailscale serve --bg --https=443 4400
```

Then start vibe-voice with `--public-url https://<host>.<tailnet>.ts.net` so the link it
prints (and Claude posts) is the right one.

Without https (plain `http://<ip>:4400` on the same wifi) everything works except the
in-page mic: tap the text box and use your keyboard's dictation button instead.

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
