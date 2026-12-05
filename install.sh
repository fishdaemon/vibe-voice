#!/usr/bin/env bash
# vibe-voice installer. Safe to run again at any time: it updates and re-checks.
#
#   git clone https://github.com/fishdaemon/vibe-voice ~/src/vibe-voice && ~/src/vibe-voice/install.sh
#
# What it does, all inside your home folder and without sudo:
#   1. finds Node 18+ (or gets it with mise / nvm / fnm / volta if you have one of them)
#   2. installs the one npm dependency
#   3. puts a `vibe-voice` command in ~/.local/bin
#   4. installs the "vibe test" skill into ~/.claude/skills
#   5. runs `vibe-voice doctor`, which lists anything still missing and who has to fix it
set -u

REPO_URL="https://github.com/fishdaemon/vibe-voice"
say() { printf '%s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

# --- where is the code? ---
SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)"
if [ -f "$SELF_DIR/src/cli.js" ]; then
  DIR="$SELF_DIR"
else
  # Run on its own (for example piped from curl): fetch the repo first.
  DIR="${VIBE_VOICE_HOME:-$HOME/src/vibe-voice}"
  command -v git >/dev/null || die "git is not installed."
  if [ -d "$DIR/.git" ]; then
    say "Updating $DIR"
    git -C "$DIR" pull --ff-only || say "  (could not update; using what is there)"
  else
    say "Cloning into $DIR"
    mkdir -p "$(dirname "$DIR")"
    git clone "$REPO_URL" "$DIR" || die "could not clone $REPO_URL"
  fi
  [ -f "$DIR/src/cli.js" ] || die "$DIR has no src/cli.js. Is the default branch empty? Try: git -C $DIR checkout vibe-test-loop"
fi

# --- Node 18+ ---
node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0] >= 18' 2>/dev/null)" = "true" ]; }
NODE=""
try_node() { if [ -z "$NODE" ] && [ -n "${1:-}" ] && node_ok "$1"; then NODE="$1"; fi; }

try_node "$(command -v node 2>/dev/null)"
if command -v mise >/dev/null 2>&1; then
  try_node "$(mise which node 2>/dev/null)"
  if [ -z "$NODE" ]; then
    say "No Node 18+ found. Installing Node LTS with mise…"
    mise use -g node@lts >/dev/null 2>&1 || mise install node@lts
    try_node "$(mise which node 2>/dev/null)"
    try_node "$(mise exec node@lts -- which node 2>/dev/null)"
  fi
fi
if [ -z "$NODE" ] && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  try_node "$(nvm which default 2>/dev/null)"
  if [ -z "$NODE" ]; then say "Installing Node LTS with nvm…"; nvm install --lts >/dev/null && try_node "$(nvm which default 2>/dev/null)"; fi
fi
if [ -z "$NODE" ] && command -v fnm >/dev/null 2>&1; then
  say "Installing Node LTS with fnm…"; fnm install --lts >/dev/null 2>&1
  try_node "$(fnm exec --using=lts-latest which node 2>/dev/null)"
fi
if [ -z "$NODE" ] && command -v volta >/dev/null 2>&1; then
  say "Installing Node with volta…"; volta install node >/dev/null 2>&1
  try_node "$(volta which node 2>/dev/null)"
fi
[ -n "$NODE" ] || die "Node.js 18 or newer is needed and no version manager (mise, nvm, fnm, volta) was found.
Install one of these, then run this script again:
  mise:  curl https://mise.run | sh && ~/.local/bin/mise use -g node@lts
  apt:   sudo apt install nodejs npm"
NODE_BIN="$(dirname "$NODE")"
say "Node: $NODE ($("$NODE" --version))"

# --- dependency ---
say "Installing the npm dependency…"
(cd "$DIR" && PATH="$NODE_BIN:$PATH" npm install --no-audit --no-fund --loglevel=error) || die "npm install failed."

# --- the vibe-voice command ---
BIN_DIR="${VIBE_VOICE_BIN:-$HOME/.local/bin}"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/vibe-voice" <<WRAP
#!/bin/sh
# Written by vibe-voice install.sh. Uses a fixed Node so it works from any shell.
export PATH="$NODE_BIN:\$PATH"
exec "$NODE" "$DIR/src/cli.js" "\$@"
WRAP
chmod +x "$BIN_DIR/vibe-voice"
say "Command: $BIN_DIR/vibe-voice"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) say "  Note: $BIN_DIR is not on your PATH. Use the full path above, or add it:  export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac

# --- skill + check ---
"$BIN_DIR/vibe-voice" install-skill || die "could not install the skill."
say ""
"$BIN_DIR/vibe-voice" doctor
say ""
say "Installed. Fix any ✗ above (run this script again afterwards to re-check)."
say "Then, in Claude Code, in any project: say \"vibe test\"."
