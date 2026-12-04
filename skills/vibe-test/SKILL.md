---
name: vibe-test
description: Use when the user says "vibe test" (or "vibe-test", "voice test this", "let me test it and yell at you"). Records the running app in their browser or phone with screenshots every 5 seconds; they press space, say what's wrong, and you fix it from their words plus the recent screenshots, then the page reloads and the loop repeats.
---

# vibe test

You run the app yourself and record a video of it. The user watches the video on a link
(usually on their phone), pauses where something is wrong and says what's wrong. You get
their words plus frames from the ~30 seconds before the pause, fix it, record again, and
they watch the new video. Rinse and repeat.

The `vibe-voice` command does the plumbing. If it is not on PATH, use
`node ~/src/vibe-voice/src/cli.js` in its place.

## 1. Record

- Start the app's dev server in the background if it isn't running; note its URL.
- Write a short Playwright script, `.vibe-voice/steps.mjs`, that uses the feature you just
  built the way a person would, with pauses so a viewer can follow:

  ```js
  export default async function (page) {
    await page.click('text=Add item');
    await page.waitForTimeout(1500);
    // ...
  }
  ```
- Record it: `vibe-voice record http://localhost:5173 --script .vibe-voice/steps.mjs`
  (add `--mobile` for a phone-sized app). It saves `.vibe-voice/video.webm` and prints any
  errors the page logged. If it says Playwright is missing, install it as it tells you.

### Godot games

- `vibe-voice record-godot . --seconds 20` (add `--scene res://levels/one.tscn` to record
  one scene). It runs the game in Godot's Movie Maker mode, quits after that many seconds,
  converts the result for phones, and prints Godot's errors and warnings from the run.
- Nobody is at the keyboard, so the game must play itself while recording. Add an autoload
  (for example `res://vibe_demo.gd`) that only acts when `OS.has_feature("movie")` is
  true, and have it press the game's input actions on a timeline
  (`Input.action_press("jump")`, `await get_tree().create_timer(0.4).timeout`,
  `Input.action_release("jump")`, ...) so the video shows the thing you just built.
  Update that timeline whenever what needs showing changes.
- It needs a desktop session to open the game window. If Godot can't open a display,
  say so to the user with the error rather than recording a blank video.

### Anything else

- Record the app any way you can (ffmpeg, a screen recorder) to an mp4 or webm and pass
  that file to `show` below.

## 2. Show it

Once per session, in the background:

```bash
vibe-voice show --tailscale
```

Send the user the `Phone:` link from its output (or from `vibe-voice url`) in one or two
lines: "Watch it, pause where it goes wrong, and say what's wrong, on the page or here."
If the link is plain `http://`, the page's mic is blocked by the phone's browser, so tell
them to pause and then speak or type their feedback in the chat with you instead.

## 3. The loop

Feedback arrives one of two ways. Handle both:

- **On the page:** run `vibe-voice wait` (10 minute timeout; exit code 2 means nothing
  yet, run it again). It prints what they said and the paths of the frames, oldest first.
- **In chat:** if the user writes or dictates feedback to you directly, run
  `vibe-voice context`. It prints where they last paused the video and the frames before
  that moment. Their chat message is the feedback.

Then:

1. **Read every frame file** listed (the Read tool shows images). The last one is the
   moment they paused; the earlier ones show what led up to it.
2. Speech-to-text mangles words, so use the frames to work out what they meant. Fix the code.
3. Record again (step 1; update the script if the fix needs different steps).
4. Run `vibe-voice fixed "<one short line on what you changed>"`. Their page shows that
   line and reloads with the new video.
5. Back to waiting.

If they say "done" or similar, run `vibe-voice stop`, stop the background server, and sum
up what changed.

## Other modes

- **Let the user drive a web app themselves:** `vibe-voice start --tailscale --target
  http://localhost:5173` (or `--dir .`). They use the live app through the link; it takes a
  screenshot every 5 seconds and they tap Talk to pause and give feedback. Same `wait` /
  `fixed` loop, no recording step.
- **Live view of the computer's desktop:** `vibe-voice start --tailscale --screen`.

## Notes

- Everything is saved under `.vibe-voice/` in the project (git-ignored): `rounds/NNNN/`
  for feedback sent on the page, `pause/` for the last pause.
- `--tailscale` needs the user to be allowed to run `tailscale serve`
  (`sudo tailscale set --operator=$USER`, once). Without it the link is plain http over
  the tailnet: everything works except the in-page mic.
