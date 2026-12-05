#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APPIMAGE="$DIR/release/LuminaDesk-1.1.0-x86_64.AppImage"

if [ -x "$APPIMAGE" ]; then
  exec "$APPIMAGE" --appimage-extract-and-run --no-sandbox
fi

echo "未找到 AppImage，改用生产模式开发启动。" >&2
exec env LUMINA_MODE=production "$DIR/node_modules/.bin/electron" --no-sandbox "$DIR"
