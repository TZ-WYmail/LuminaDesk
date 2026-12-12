#!/usr/bin/env bash
set -euo pipefail

# One-command local build, test, .deb package install, and app relaunch.
# Usage:
#   bash scripts/install-local-deb.sh
#   bash scripts/install-local-deb.sh --bump patch
#   bash scripts/install-local-deb.sh --skip-tests --no-relaunch

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

bump_arg=""
skip_tests=0
relaunch=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bump)
      bump_arg="${2:?Missing bump target (patch|minor|major|X.Y.Z)}"
      shift 2
      ;;
    --skip-tests)
      skip_tests=1
      shift
      ;;
    --no-relaunch)
      relaunch=0
      shift
      ;;
    -h|--help)
      sed -n '3,10p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

current_version="$(node scripts/set-version.mjs --check)"
if [[ -n "$bump_arg" ]]; then
  IFS='.' read -r maj min pat <<<"${current_version%%-*}"
  case "$bump_arg" in
    patch) next_version="${maj}.${min}.$((pat + 1))" ;;
    minor) next_version="${maj}.$((min + 1)).0" ;;
    major) next_version="$((maj + 1)).0.0" ;;
    *)     next_version="$bump_arg" ;;
  esac
  echo ">>> Updating version: $current_version -> $next_version"
  node scripts/set-version.mjs "$next_version"
  current_version="$(node scripts/set-version.mjs --check "$next_version")"
fi

echo ">>> LuminaDesk version: $current_version"

if command -v sccache >/dev/null 2>&1; then
  export RUSTC_WRAPPER="sccache"
  echo ">>> Rust cache enabled: sccache"
fi

if [[ -z "${RUSTFLAGS:-}" ]]; then
  if command -v mold >/dev/null 2>&1; then
    export RUSTFLAGS="-C link-arg=-fuse-ld=mold"
    echo ">>> Fast linker enabled: mold"
  elif command -v ld.lld >/dev/null 2>&1; then
    export RUSTFLAGS="-C link-arg=-fuse-ld=lld"
    echo ">>> Fast linker enabled: lld"
  fi
fi

if [[ "$skip_tests" -eq 0 ]]; then
  echo ">>> Running TypeScript check and Cargo unit tests..."
  pnpm --dir app exec tsc --noEmit
  cargo test --locked --manifest-path src-tauri/Cargo.toml
fi

echo ">>> Building release .deb bundle..."
cargo tauri build --ci --bundles deb -- --locked

deb_path="$ROOT_DIR/src-tauri/target/release/bundle/deb/LuminaDesk_${current_version}_amd64.deb"
if [[ ! -f "$deb_path" ]]; then
  echo "Expected package not found: $deb_path" >&2
  exit 1
fi

echo ">>> Stopping any running LuminaDesk instance before install..."
pkill -TERM -x luminadesk || true
sleep 0.6
pkill -KILL -x luminadesk || true

echo ">>> Installing $deb_path ..."
if [[ $EUID -eq 0 ]]; then
  dpkg -i "$deb_path"
elif sudo -n true 2>/dev/null || [[ -t 0 ]]; then
  sudo dpkg -i "$deb_path"
elif command -v pkexec >/dev/null 2>&1; then
  pkexec dpkg -i "$deb_path"
else
  echo "Need sudo or pkexec to install $deb_path" >&2
  exit 1
fi

dpkg -s lumina-desk | grep -E "^(Package:|Version:|Status:)"

if [[ "$relaunch" -eq 1 ]] && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  echo ">>> Relaunching /usr/bin/luminadesk..."
  setsid -f /usr/bin/luminadesk >/dev/null 2>&1 </dev/null
  sleep 1
  pgrep -af "/usr/bin/luminadesk" || true
fi

echo ">>> Done! LuminaDesk $current_version is installed."
