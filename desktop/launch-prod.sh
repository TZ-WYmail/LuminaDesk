#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
VERSION="$(node -p 'require(process.argv[1]).version' "$DIR/package.json")"
APPIMAGE="$DIR/release/LuminaDesk-$VERSION-x86_64.AppImage"

if [ -x "$APPIMAGE" ]; then
  exec "$APPIMAGE" --appimage-extract-and-run --no-sandbox
fi

echo "未找到 AppImage，使用开发环境启动正式界面。" >&2
exec env LUMINA_ENV=development LUMINA_MODE=production "$DIR/node_modules/.bin/electron" --no-sandbox "$DIR"
