# vibe-voice

**Asked to install or set this up?** Follow [INSTALL.md](INSTALL.md): clone, run
`./install.sh`, fix what `vibe-voice doctor` reports.

**Asked to "vibe test" something?** The loop is in
[skills/vibe-test/SKILL.md](skills/vibe-test/SKILL.md).

**Working on vibe-voice itself?** Plain Node, no build step. `src/cli.js` is the command,
`src/server.js` the server, `src/overlay.js` the script injected into pages, and
`skills/vibe-test/SKILL.md` the skill that `install-skill` copies. Run `npm test` before
committing.

## Docker and Compose

**Tooling is always a Docker image, run through Docker Compose.** vibe-voice and anything
it needs (Node, Playwright and Chromium, Godot with a virtual display, ffmpeg) are built
into an image from this repo's `Dockerfile` and run with `docker compose run --rm
vibe-voice …`. Nothing is installed on the host except Docker (with the NVIDIA runtime
where a GPU is needed) and Tailscale. Pin versions in the `Dockerfile`; it is the record
of what the tool needs. Until the image exists (issue #5), `install.sh` is the stopgap.
