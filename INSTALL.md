# Set up vibe-voice (instructions for Claude)

The user gave you this repo's URL and wants vibe-voice set up on this machine. Do it
yourself. Only stop for things that need the user: a password, a login, a setting in a
web console.

## 1. Install

```bash
git clone https://github.com/fishdaemon/vibe-voice ~/src/vibe-voice   # or: git -C ~/src/vibe-voice pull
~/src/vibe-voice/install.sh
```

`install.sh` is safe to run again. Without sudo, it finds or installs Node (through mise,
nvm, fnm or volta), installs the dependency, puts a `vibe-voice` command in `~/.local/bin`,
installs the "vibe test" skill into `~/.claude/skills`, and ends with `vibe-voice doctor`.

If it says Node is missing and there is no version manager, ask the user before installing
one.

## 2. Fix what doctor reports

Each ✗ line says what is wrong. Who fixes it:

| Doctor says | What to do |
| --- | --- |
| Tailscale is not installed | Linux, and `sudo -n true` works: `curl -fsSL https://tailscale.com/install.sh \| sh`. Otherwise tell the user to install it from https://tailscale.com/download. |
| Tailscale not running / not logged in | `sudo -n tailscale up` if sudo needs no password, and give the user the login link it prints. Otherwise ask the user to run `sudo tailscale up`. |
| May not run tailscale serve | The user runs once: `sudo tailscale set --operator=$USER` (you can, if `sudo -n true` works). |
| HTTPS is off for your tailnet | Only the user can: https://login.tailscale.com/admin/dns → HTTPS Certificates → Enable. |
| ffmpeg / Godot / Playwright missing (– lines) | Install only what the user's projects need: ffmpeg always helps; Godot for Godot games; Playwright (`npm install -g playwright && npx playwright install chromium`) for web apps. Ask if you don't know what they build. |

Tailscale is what lets the user open the video link on their phone from anywhere, over
https so the phone's microphone works. Without it vibe-voice still works on the same
network over plain http; feedback is then typed or spoken in the chat instead of on the page.

Running in a container with Tailscale on the host? Don't install Tailscale inside. Tell the
user to publish port 4400 and run `tailscale serve --bg --https=443 4400` on the host.

Run `~/src/vibe-voice/install.sh` (or `vibe-voice doctor`) again after each fix.

## 3. Tell the user

In a few lines: what is installed, anything left for them (with the exact command or
link), that the Tailscale app must be on their phone and logged in to the same account,
and that from now on they open Claude Code in a project and say **"vibe test"**.

The skill at `~/.claude/skills/vibe-test/SKILL.md` has the rest: how to record, show the
link, and run the feedback loop.
