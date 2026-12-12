#!/usr/bin/env bash
set -euo pipefail

tag="${1:?Pass an annotated release tag}"
[[ "$tag" == v* ]]
version="$(node scripts/set-version.mjs --check "${tag#v}")"
ref="refs/tags/$tag"

if [[ "$(git cat-file -t "$ref")" != tag ]]; then
  echo "Release tag $tag must be annotated." >&2
  exit 1
fi
commit="$(git rev-parse "$ref^{commit}")"
if [[ "$(git rev-parse HEAD)" != "$commit" ]] ||
    ! git merge-base --is-ancestor "$commit" refs/remotes/origin/main; then
  echo "Check out the commit tagged $tag from origin/main before building." >&2
  exit 1
fi

channel=production
if [[ "$version" == *-* ]]; then
  channel=staging
fi
printf 'version=%s\nchannel=%s\n' "$version" "$channel"
