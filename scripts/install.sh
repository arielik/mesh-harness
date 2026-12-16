#!/bin/sh
# Install or update mesh-harness (the `mesh` command) for the current user, without sudo.
#
#   curl -fsSL https://github.com/arielik/mesh-harness/releases/latest/download/install.sh | sh
#
# It downloads the release package from GitHub, checks it against the release's SHA256SUMS, and
# installs it with npm under ~/.local (bin/mesh). Run it again to update: an existing setup (hooks,
# skill, daemon) is refreshed, and a running daemon restarts in place, keeping its runs.
#
# Environment:
#   MESH_VERSION   a release such as 0.2.0 (default: the latest release)
#   MESH_REPO      GitHub owner/repo to download from (default: arielik/mesh-harness)
#   MESH_RELEASE_URL  base URL of a releases mirror (https:, or http: on loopback) serving
#                  latest/download/<file> and download/v<version>/<file>; wins over MESH_REPO
#   MESH_PREFIX    install prefix (default: ~/.local; the command lands in $MESH_PREFIX/bin)
#   MESH_PACKAGE   a local .tgz or a URL to install instead of a GitHub release
#   MESH_NO_SETUP  1: don't refresh an existing setup after updating
set -eu

REPO="${MESH_REPO:-arielik/mesh-harness}"
PREFIX="${MESH_PREFIX:-$HOME/.local}"
VERSION="${MESH_VERSION:-latest}"
BASE="${MESH_RELEASE_URL:-https://github.com/$REPO/releases}"
BASE="${BASE%/}"

say() { printf '%s\n' "$*"; }
fail() { printf 'mesh install: %s\n' "$*" >&2; exit 1; }

# ---- requirements ----
command -v node >/dev/null 2>&1 || fail "Node.js 22.13+ or 24+ is required (https://nodejs.org); install it and run this again."
command -v npm >/dev/null 2>&1 || fail "npm is required (it ships with Node.js)."
node -e '
  const [maj, min] = process.versions.node.split(".").map(Number);
  process.exit(maj >= 24 || (maj === 22 && min >= 13) ? 0 : 1);
' || fail "Node.js $(node -v) is too old: mesh needs 22.13+ or 24+."
command -v curl >/dev/null 2>&1 || fail "curl is required (the Claude Code hooks use it too)."
case "$BASE" in
  https://*|http://127.0.0.1[:/]*|http://localhost[:/]*|http://\[::1\][:/]*) ;;
  *) fail "MESH_RELEASE_URL must be an https: URL (http: only on a loopback host): $BASE" ;;
esac

# sha256 FILE: the file's SHA-256 in hex, or nothing when neither sha256sum nor shasum is installed.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# ---- the package ----
TMP="$(mktemp -d 2>/dev/null || mktemp -d -t mesh)"
trap 'rm -rf "$TMP"' EXIT INT TERM
PKG="$TMP/mesh-harness.tgz"
if [ -n "${MESH_PACKAGE:-}" ]; then
  case "$MESH_PACKAGE" in
    http://*|https://*) curl -fsSL "$MESH_PACKAGE" -o "$PKG" || fail "could not download $MESH_PACKAGE" ;;
    *) [ -f "$MESH_PACKAGE" ] || fail "$MESH_PACKAGE: no such file"; cp "$MESH_PACKAGE" "$PKG" ;;
  esac
  say "Installing $MESH_PACKAGE as given; its checksum is not verified."
else
  # For "latest", the manifest names the release, and everything else comes from that release's
  # own folder, so the package and its checksums never come from two releases.
  FILE="mesh-harness.tgz"
  MANIFEST_READ=""
  if [ "$VERSION" = "latest" ]; then
    MANIFEST="$TMP/mesh-harness.json"
    if curl -fsSL "$BASE/latest/download/mesh-harness.json" -o "$MANIFEST" 2>/dev/null; then
      VERSION="$(node -p 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); /^[0-9A-Za-z.+-]+$/.test(m.version) ? m.version : ""' "$MANIFEST" 2>/dev/null || true)"
      FILE="$(node -p 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); /^mesh-harness-[0-9A-Za-z.+-]+\.tgz$/.test(m.package) ? m.package : ""' "$MANIFEST" 2>/dev/null || true)"
      if [ -z "$VERSION" ] || [ -z "$FILE" ]; then fail "$BASE/latest/download/mesh-harness.json is not a mesh release manifest"; fi
      DIR="$BASE/download/v$VERSION"
      MANIFEST_READ=1
    else
      say "The latest release has no mesh-harness.json (it predates 0.1.51); installing it without a version check."
      VERSION="latest"
      DIR="$BASE/latest/download"
    fi
  else
    VERSION="${VERSION#v}"
    DIR="$BASE/download/v$VERSION"
  fi
  URL="$DIR/$FILE"
  say "Downloading $URL"
  curl -fsSL "$URL" -o "$PKG" || fail "could not download $URL (is there a release?)"
  # ---- checksum ----
  if curl -fsSL "$DIR/SHA256SUMS" -o "$TMP/SHA256SUMS" 2>/dev/null; then
    want="$(awk -v f="$FILE" '$2 == f || $2 == "*" f {print $1; exit}' "$TMP/SHA256SUMS")"
    [ -n "$want" ] || fail "$DIR/SHA256SUMS has no line for $FILE"
    got="$(sha256 "$PKG")"
    if [ -z "$got" ]; then
      say "Neither sha256sum nor shasum is installed; the package's checksum was not verified."
    elif [ "$got" = "$want" ]; then
      say "Checksum verified ($FILE)"
    else
      fail "checksum mismatch for $URL: expected $want, got $got (a damaged download or a mirror out of step); nothing was installed"
    fi
  elif [ -n "$MANIFEST_READ" ]; then
    # A release with a manifest (0.1.51 and later) always has SHA256SUMS: a missing one is a failure.
    fail "could not download $DIR/SHA256SUMS; nothing was installed"
  else
    say "This release has no SHA256SUMS (it predates 0.1.51); the package's checksum was not verified."
  fi
fi

# ---- install ----
had_mesh=""
[ -x "$PREFIX/bin/mesh" ] && had_mesh=1
say "Installing into $PREFIX"
npm install --global --prefix "$PREFIX" --no-fund --no-audit --loglevel=error "$PKG" >/dev/null \
  || fail "npm install failed"
MESH="$PREFIX/bin/mesh"
[ -x "$MESH" ] || fail "npm did not create $MESH"
say "Installed mesh $("$MESH" --version | tail -n 1)"

# ---- refresh an existing setup ----
CONFIG_DIR="${MESH_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/mesh}"
if [ -f "$CONFIG_DIR/daemon.json" ] && [ "${MESH_NO_SETUP:-}" != "1" ]; then
  if "$MESH" upgrade --help >/dev/null 2>&1; then
    # 0.1.51 and later: the daemon restarts itself in place (its headless runs and tmux sessions
    # live on), and the setup is refreshed for the agents that are set up.
    say "Restarting the mesh daemon and refreshing your setup"
    "$MESH" upgrade --restart || say "mesh upgrade --restart did not finish; after doing what it asks (such as restarting the daemon yourself), run mesh upgrade --restart again to refresh your setup"
  else
    say "Refreshing your setup (hooks, skill, MCP server)"
    "$MESH" setup >/dev/null || say "mesh setup failed; run it yourself to see why"
    if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet mesh.service 2>/dev/null; then
      systemctl --user restart mesh.service && say "Restarted the mesh daemon (systemd user service)"
    elif [ "$(uname)" = "Darwin" ] && launchctl print "gui/$(id -u)/dev.mesh-harness.daemon" >/dev/null 2>&1; then
      launchctl kickstart -k "gui/$(id -u)/dev.mesh-harness.daemon" && say "Restarted the mesh daemon (launchd agent)"
    else
      say "If the daemon is running, restart it (mesh up) to use the new version."
    fi
  fi
fi

# ---- next steps ----
case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *) say ""; say "Add $PREFIX/bin to your PATH, for example:"; say "  echo 'export PATH=\"$PREFIX/bin:\$PATH\"' >> ~/.bashrc" ;;
esac
if [ -z "$had_mesh" ] && [ ! -f "$CONFIG_DIR/daemon.json" ]; then
  say ""
  say "Next:"
  say "  mesh setup          # hooks, MCP server and skill for Claude Code"
  say "  mesh up --install   # keep the daemon running (prints one command to run)"
  say "  mesh doctor"
fi
