#!/usr/bin/env bash
# Builds the LockPaperScribbles AppImage on Linux.
# Usage (from the project folder):  bash scripts/build-linux.sh
# Everything it prints also goes to build-linux.log.
set -euo pipefail
cd "$(dirname "$0")/.."
exec > >(tee build-linux.log) 2>&1

echo "== LockPaperScribbles Linux build =="
echo "System: $(uname -srm)"
[ -r /etc/os-release ] && . /etc/os-release && echo "Distro: ${PRETTY_NAME:-unknown}"
echo "Session: ${XDG_SESSION_TYPE:-unknown}"

# 1. System libraries Tauri needs (asks for your password via sudo).
echo "== Installing system packages =="
if command -v apt-get >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y build-essential curl wget file pkg-config \
    libwebkit2gtk-4.1-dev libxdo-dev libssl-dev \
    libayatana-appindicator3-dev librsvg2-dev
elif command -v dnf >/dev/null; then
  sudo dnf install -y gcc gcc-c++ make curl wget file pkgconf-pkg-config \
    webkit2gtk4.1-devel openssl-devel libxdo-devel \
    libappindicator-gtk3-devel librsvg2-devel
elif command -v pacman >/dev/null; then
  sudo pacman -S --needed --noconfirm base-devel curl wget file openssl \
    webkit2gtk-4.1 xdotool libappindicator-gtk3 librsvg
else
  echo "Unknown package manager: install the Tauri prerequisites by hand:"
  echo "https://v2.tauri.app/start/prerequisites/#linux"
  exit 1
fi

# 2. Rust.
if ! command -v cargo >/dev/null; then
  [ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
fi
if ! command -v cargo >/dev/null; then
  echo "== Installing Rust (rustup, for your user only) =="
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  . "$HOME/.cargo/env"
fi
echo "Rust: $(rustc --version)"

# 3. Node.js 18 or newer.
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo "Node.js 18 or newer is needed (found: $(node --version 2>/dev/null || echo none))."
  echo "Install it from https://nodejs.org (LTS) or with nvm, then run this script again."
  exit 1
fi
echo "Node: $(node --version)"

# 4. Build.
echo "== Installing npm packages =="
npm ci
echo "== Building the AppImage (first build takes several minutes) =="
# APPIMAGE_EXTRACT_AND_RUN: the bundler's own AppImage tools run without FUSE.
# NO_STRIP: avoids a strip failure on newer distros.
export APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true
npx tauri build --bundles appimage

out=$(ls -t src-tauri/target/release/bundle/appimage/*.AppImage | head -n1)
mkdir -p dist
cp "$out" dist/
chmod +x "dist/$(basename "$out")"
echo
echo "== Done =="
echo "AppImage: $(pwd)/dist/$(basename "$out")"
