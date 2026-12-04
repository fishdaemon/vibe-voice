# Install vibe-voice (instructions for Claude)

The user pasted something like *"Install vibe-voice: follow INSTALL.md in
github.com/fishdaemon/vibe-voice"*. Do the steps yourself, on this machine, and only stop
for things that need the user (a password, a login, a setting in a web console).

1. **Get the code** into `~/src/vibe-voice`:
   - If that folder exists and is this repo: `git -C ~/src/vibe-voice pull`
   - Otherwise: `git clone https://github.com/fishdaemon/vibe-voice ~/src/vibe-voice`
   - If the default branch is empty, use the `vibe-test-loop` branch.
   - No `node` on PATH? Use the user's version manager (`mise`, `nvm`, `volta`, `fnm`) if
     there is one, e.g. `mise use -g node@lts`. Don't install Node any other way without asking.
2. **Install it**: `cd ~/src/vibe-voice && npm install && npm link`
   - If `npm link` fails on permissions, don't use sudo. Instead add
     `alias vibe-voice="node $HOME/src/vibe-voice/src/cli.js"` to the user's shell rc, and
     use `node ~/src/vibe-voice/src/cli.js` in place of `vibe-voice` for the rest of this.
3. **Install the skill**: `vibe-voice install-skill`
4. **Check the setup**: `vibe-voice doctor`. It prints ✓/✗ lines with the fix for each ✗.
   - **Tailscale missing:** on Linux you may install it yourself with
     `curl -fsSL https://tailscale.com/install.sh | sh` if `sudo -n true` succeeds (sudo
     without a password). Otherwise, or on Mac/Windows, tell the user to install it from
     https://tailscale.com/download.
   - **Tailscale not logged in:** run `sudo -n tailscale up` if sudo works without a
     password and post the login link it prints so the user can tap it; otherwise ask the
     user to run `sudo tailscale up`.
   - **Not allowed to run `tailscale serve`:** the user runs once
     `sudo tailscale set --operator=$USER` (or you do, if `sudo -n true` works).
   - **HTTPS off:** only the user can do this. Send them
     https://login.tailscale.com/admin/dns → HTTPS Certificates → Enable.
   - **Running in a container** with Tailscale on the host: skip installing Tailscale here.
     Tell the user to publish port 4400 from the container and run, on the host,
     `tailscale serve --bg --https=443 4400`.
   Run `vibe-voice doctor` again after each fix.
5. **Recording tools:** `ffmpeg` is needed (check `ffmpeg -version`; if missing, tell the
   user to install it). For Godot games, `godot --version` must work (Godot 4). For web
   apps, Playwright: `npm install -g playwright && npx playwright install chromium`.
   Install only what the user's projects need; ask if unsure.
6. **Tell the user** in a few lines: what is installed, anything left for them to do (with
   the link or command), and that from now on they just say **"vibe test"** in any project.
   Also remind them to have the Tailscale app on their phone, logged in to the same account.
