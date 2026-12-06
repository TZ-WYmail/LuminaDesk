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
    copy_bundle "LuminaDesk-Electron_${version}_amd64.AppImage" "desktop/release/LuminaDesk-$version-x86_64.AppImage"
    ;;
  staging)
    copy_bundle "LuminaDesk-Staging_${version}_amd64.AppImage" "$bundle_dir/appimage/LuminaDesk Staging_${version}_amd64.AppImage"
    copy_bundle "LuminaDesk-Staging-Electron_${version}_amd64.AppImage" "desktop/release-staging/LuminaDesk-Staging-$version-x86_64.AppImage"
    ;;
  *)
    echo "Unknown release channel: $channel" >&2
    exit 1
    ;;
esac

cd -- "$output_dir"
sha256sum -- *.deb *.AppImage > SHA256SUMS
sha256sum -c SHA256SUMS
