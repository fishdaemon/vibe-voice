# vibe-voice

**Asked to install or set this up?** Follow [INSTALL.md](INSTALL.md): clone, run
`./install.sh`, fix what `vibe-voice doctor` reports.

**Asked to "vibe test" something?** The loop is in
[skills/vibe-test/SKILL.md](skills/vibe-test/SKILL.md).

**Working on vibe-voice itself?** Plain Node, no build step. `src/cli.js` is the command,
`src/server.js` the server, `src/overlay.js` the script injected into pages, and
`skills/vibe-test/SKILL.md` the skill that `install-skill` copies. Run `npm test` before
committing.
