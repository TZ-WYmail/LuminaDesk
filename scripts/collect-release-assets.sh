#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

channel="${1:?Pass staging or production}"
version="$(node scripts/set-version.mjs --check "${2:?Pass the release version}")"
bundle_dir="${3:?Pass the Tauri bundle directory}"
output_dir="${4:?Pass a new output directory}"

copy_bundle() {
  local destination="$1"
  local source="$2"
  cp -- "$source" "$output_dir/$destination"
}

mkdir -- "$output_dir"
case "$channel" in
  production)
    copy_bundle "LuminaDesk_${version}_amd64.deb" "$bundle_dir/deb/LuminaDesk_${version}_amd64.deb"
    copy_bundle "LuminaDesk_${version}_amd64.AppImage" "$bundle_dir/appimage/LuminaDesk_${version}_amd64.AppImage"
    ;;
  staging)
    copy_bundle "LuminaDesk-Staging_${version}_amd64.AppImage" "$bundle_dir/appimage/LuminaDesk Staging_${version}_amd64.AppImage"
    ;;
  *)
    echo "Unknown release channel: $channel" >&2
    exit 1
    ;;
esac

cd -- "$output_dir"
sha256sum -- *.deb *.AppImage > SHA256SUMS
sha256sum -c SHA256SUMS

if [[ "$channel" == "production" ]]; then
  node --input-type=commonjs -e '
    const fs = require("fs");
    const lines = fs.readFileSync("SHA256SUMS", "utf8").trim().split(/\r?\n/);
    const assets = {};
    for (const line of lines) {
      const [hash, file] = line.trim().split(/\s+/);
      if (hash && file) assets[file.replace(/^\*/, "")] = { sha256: hash, size: fs.statSync(file.replace(/^\*/, "")).size };
    }
    const manifest = {
      version: process.argv[1],
      tag: "v" + process.argv[1],
      generatedAt: new Date().toISOString(),
      assets,
    };
    fs.writeFileSync("latest.json", JSON.stringify(manifest, null, 2) + "\n");
  ' "$version"
fi
