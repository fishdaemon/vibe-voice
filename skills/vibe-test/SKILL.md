---
name: vibe-test
description: Use when the user says "vibe test" (or "vibe-test", "voice test this", "let me test it and yell at you"). Records the running app in their browser or phone with screenshots every 5 seconds; they press space, say what's wrong, and you fix it from their words plus the recent screenshots, then the page reloads and the loop repeats.
---

# vibe test

A voice feedback loop. The user uses the app, presses **space** (or taps 🎤 on a phone),
says what's wrong, and you get their words plus the last ~30 seconds of screenshots.
You fix it, the page reloads by itself, and they keep going. Rinse and repeat.

The `vibe-voice` command does the plumbing. If it is not on PATH, use
`npx -y github:fishdaemon/vibe-voice` in its place in every command below.

## 1. Get the app running

- Find how this project runs (package.json scripts, README, framework). Start the dev
  server in the background if it isn't already running, and note its URL, e.g.
  `http://localhost:5173`.
- No dev server (plain HTML/JS)? Skip this and use `--dir <folder>` in step 2.

- Not a web app (a desktop program, a game window, a GUI in a container)? Start it so it
  is visible on this computer's desktop and use `--screen` in step 2 instead of
  `--target`: the user then watches the desktop as live video on their link.

## 2. Start recording

Run in the background (it keeps running for the whole session):

```bash
vibe-voice start --tailscale --target http://localhost:5173     # or: --dir .
```

**Use `--tailscale` unless the user is clearly sitting at this computer.** It runs
`tailscale serve` so the app gets an https address on their tailnet, e.g.
`https://my-pc.tail1234.ts.net/`. Their phone opens that over Tailscale from anywhere,
and https is what lets the phone's mic work. This is the normal case when they drive you
from their phone (Remote Control, the Claude app).

If the output says Tailscale isn't available here (for example you run inside a
container and Tailscale runs on the host), tell the user to run, on the host:
`tailscale serve --bg --https=443 4400` (with port 4400 published from the container),
and restart with `--public-url https://<host>.<tailnet>.ts.net` so the link is right.
Ask them for that hostname if you can't find it.

Read its output (or run `vibe-voice url`) and send the user, in two or three lines:
- **the link** from the `Phone:` line. They tap it from the chat on their phone.
- "Use the app. Tap 🎤 Talk (or press space on a computer), say what's wrong, then Send."

## 3. The loop

Repeat until the user says they are done:

1. Run `vibe-voice wait` in the foreground with a 10 minute timeout. It blocks until
   the user sends feedback, then prints what they said, any browser console errors, and
   the paths of the screenshots, oldest first. Exit code 2 means nothing came in yet:
   just run it again, without messaging the user.
2. **Read every screenshot file** listed (the Read tool shows images). The last one is the
   moment they paused. Earlier ones show what led up to it, so look at all of them: a
   flicker, a jump or a missing animation only shows up across frames.
3. Treat the spoken text as a rough transcript: speech-to-text mangles words, so use the
   screenshots to work out what they meant. Fix the code. Keep changes focused on what
   they said.
4. Make sure the dev server picked up the change (most do hot reload; restart it if not).
5. Run `vibe-voice fixed "<one short line on what you changed>"`. Their browser shows
   that line and reloads, and recording starts again.
6. Back to step 1. Several rounds can queue up while you work; `wait` hands them over oldest first.

If the feedback says "done", "stop", "that's it" or similar, or the user tells you in
chat, run `vibe-voice stop`, stop the background server, and sum up what changed.

## Notes

- Feedback and screenshots are saved under `.vibe-voice/rounds/NNNN/` in the project
  (git-ignored). `feedback.md` there is the same text `wait` printed.
- On a phone over plain `http://` (the same-wifi address) the browser blocks the mic; the
  user can tap the text box and use their keyboard's dictation instead. The Tailscale
  link is https, so the in-page mic works there.
- `tailscale serve` is only reachable from the user's own tailnet, not the internet.
  vibe-voice turns it off when it stops; if it was killed hard, `tailscale serve reset`
  clears it.
- Screenshots are rendered from the page's DOM. WebGL canvases only show up if the app
  creates its context with `preserveDrawingBuffer: true`.
