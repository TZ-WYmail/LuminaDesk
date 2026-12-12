#!/usr/bin/env bash
set -euo pipefail

# Trigger a production GitHub Release cleanly from main:
#   bash scripts/release.sh --bump patch
#   bash scripts/release.sh --current --wait
#
# Checks clean tree + main ancestry, runs tests, creates an annotated vX.Y.Z
# tag, pushes main + tag over SSH to trigger .github/workflows/release.yml,
# and optionally waits for GitHub Releases to publish .deb + SHA256SUMS.

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REPO="TZ-WYmail/LuminaDesk"
bump_arg=""
use_current=0
wait_release=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bump)
      bump_arg="${2:?Pass patch|minor|major|X.Y.Z}"
      shift 2
      ;;
    --current)
      use_current=1
      shift
      ;;
    --wait)
      wait_release=1
      shift
      ;;
    -h|--help)
      sed -n '4,11p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree has uncommitted changes. Commit or stash first." >&2
  exit 1
fi

branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" != "main" ]]; then
  echo "Releases must run from 'main' (currently on '$branch'). Merge your branch into main first." >&2
  exit 1
fi

echo ">>> Fetching origin/main..."
git fetch origin main --tags
behind_count="$(git rev-list --count HEAD..origin/main)"
if [[ "$behind_count" -gt 0 ]]; then
  echo "Local 'main' is $behind_count commit(s) behind origin/main. Pull or fast-forward first." >&2
  exit 1
fi

current_version="$(node scripts/set-version.mjs --check)"
if [[ -n "$bump_arg" && "$use_current" -eq 1 ]]; then
  echo "Use either --bump or --current, not both." >&2
  exit 1
fi

if [[ -n "$bump_arg" ]]; then
  IFS='.' read -r maj min pat <<<"${current_version%%-*}"
  case "$bump_arg" in
    patch) next_version="${maj}.${min}.$((pat + 1))" ;;
    minor) next_version="${maj}.$((min + 1)).0" ;;
    major) next_version="$((maj + 1)).0.0" ;;
    *)     next_version="$bump_arg" ;;
  esac
  node scripts/set-version.mjs "$next_version"
  version="$(node scripts/set-version.mjs --check "$next_version")"
else
  version="$current_version"
fi

tag="v${version}"
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null 2>&1; then
  echo "Tag $tag already exists. Pass --bump patch to cut the next version." >&2
  exit 1
fi

echo ">>> Running TypeScript & Rust unit tests for $tag..."
pnpm --dir app exec tsc --noEmit
cargo test --locked --manifest-path src-tauri/Cargo.toml

if [[ -n "$bump_arg" ]]; then
  git add app/package.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
  git commit -m "chore: release $tag"
fi

echo ">>> Creating annotated tag $tag and pushing main + $tag..."
git tag -a "$tag" -m "LuminaDesk $tag"
git push origin main "$tag"

echo ">>> Release workflow triggered: https://github.com/${REPO}/actions/workflows/release.yml"
echo ">>> Release page (once built): https://github.com/${REPO}/releases/tag/${tag}"

if [[ "$wait_release" -eq 1 ]]; then
  api_url="https://api.github.com/repos/${REPO}/releases/tags/${tag}"
  echo ">>> Waiting for GitHub Release $tag to publish (polling every 20s)..."
  for attempt in $(seq 1 90); do
    if meta="$(curl -fsSL -H "Accept: application/vnd.github+json" -H "User-Agent: LuminaDesk-Release" "$api_url" 2>/dev/null)"; then
      ready="$(printf '%s' "$meta" | node -e '
        let raw=""; process.stdin.on("data",d=>raw+=d); process.stdin.on("end",()=>{
          const rel=JSON.parse(raw);
          const names=(rel.assets||[]).map(a=>a.name);
          const ok=!rel.draft && names.some(n=>n.endsWith(".deb")) && names.includes("SHA256SUMS");
          console.log(ok ? "READY" : "WAIT");
        });
      ')"
      if [[ "$ready" == "READY" ]]; then
        echo ">>> Published! Clients can now auto-detect $tag."
        exit 0
      fi
    fi
    sleep 20
  done
  echo "Timed out waiting for $tag assets; check GitHub Actions status." >&2
  exit 1
fi
