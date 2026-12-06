#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_ENTRY="$DIR/../app/dist-dev/index.html"

if [ ! -f "$APP_ENTRY" ]; then
  echo "未找到 UI 构建产物：$APP_ENTRY" >&2
  echo "请先运行：" >&2
  echo "  cd \"$DIR/../app\" && pnpm install && pnpm build:dev" >&2
  exit 1
fi

if [ ! -x "$DIR/node_modules/.bin/electron" ]; then
  echo "未找到 Electron。请先运行：" >&2
  echo "  cd \"$DIR\" && pnpm install" >&2
  exit 1
fi

cd "$DIR"
exec "$DIR/node_modules/.bin/electron" --no-sandbox "$DIR"
