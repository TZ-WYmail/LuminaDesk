#!/usr/bin/env bash
set -euo pipefail

# Zero-local-compile updater: downloads prebuilt release .deb + SHA256SUMS from
# GitHub Releases, verifies SHA256, installs, and relaunches LuminaDesk.
# Usage:
#   bash scripts/sync-ci-build.sh
#   bash scripts/sync-ci-build.sh --tag v1.6.0

REPO="TZ-WYmail/LuminaDesk"
TAG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)
      TAG="${2:?Pass release tag such as v1.6.0}"
      shift 2
      ;;
    -h|--help)
      sed -n '4,8p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

api_url="https://api.github.com/repos/$REPO/releases/latest"
if [[ -n "$TAG" ]]; then
  api_url="https://api.github.com/repos/$REPO/releases/tags/$TAG"
fi

echo ">>> Querying $api_url..."
meta="$(curl -fsSL -H "Accept: application/vnd.github+json" -H "User-Agent: LuminaDesk-Sync" "$api_url")"

eval "$(
  printf '%s' "$meta" | node -e '
    let raw = "";
    process.stdin.on("data", (d) => (raw += d));
    process.stdin.on("end", () => {
      const rel = JSON.parse(raw);
      const deb = (rel.assets || []).find((a) => a.name.endsWith("_amd64.deb"));
      const sums = (rel.assets || []).find((a) => a.name === "SHA256SUMS");
      if (!deb || !sums) {
        console.error("Release is missing _amd64.deb or SHA256SUMS asset");
        process.exit(1);
      }
      console.log(`REL_TAG=${JSON.stringify(rel.tag_name)}`);
      console.log(`DEB_NAME=${JSON.stringify(deb.name)}`);
      console.log(`DEB_URL=${JSON.stringify(deb.browser_download_url)}`);
      console.log(`SUMS_URL=${JSON.stringify(sums.browser_download_url)}`);
    });
  '
)"

cache_dir="${XDG_CACHE_HOME:-$HOME/.cache}/lumina-desk-updates"
mkdir -p "$cache_dir"
echo ">>> Downloading $REL_TAG ($DEB_NAME)..."
curl -fsSL "$SUMS_URL" -o "$cache_dir/SHA256SUMS"
curl -fsSL "$DEB_URL" -o "$cache_dir/$DEB_NAME.part"
mv "$cache_dir/$DEB_NAME.part" "$cache_dir/$DEB_NAME"

(
  cd "$cache_dir"
  grep "  $DEB_NAME\$" SHA256SUMS | sha256sum -c -
)

echo ">>> Installing verified $DEB_NAME..."
pkill -TERM -x luminadesk || true
sleep 0.6
pkill -KILL -x luminadesk || true

if [[ $EUID -eq 0 ]]; then
  dpkg -i "$cache_dir/$DEB_NAME"
elif sudo -n true 2>/dev/null || [[ -t 0 ]]; then
  sudo dpkg -i "$cache_dir/$DEB_NAME"
else
  pkexec dpkg -i "$cache_dir/$DEB_NAME"
fi

if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  setsid -f /usr/bin/luminadesk >/dev/null 2>&1 </dev/null
fi
echo ">>> Upgraded to $REL_TAG successfully."
