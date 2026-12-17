#!/usr/bin/env bash
# Uses a synthetic SQLite/checkpoint fixture in a disposable staging build.
set -euo pipefail
project="$(cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$project"

for executable in node cargo python3 mutter unshare dbus-run-session timeout; do
  if ! command -v "$executable" >/dev/null; then
    printf 'Native smoke requires %s; refusing to use the visible desktop.\n' "$executable" >&2
    exit 1
  fi
done
uid="$(id -u)"; gid="$(id -g)"
if ! unshare -Un --map-user="$uid" --map-group="$gid" true; then
  echo "Cannot create a private network namespace; native smoke not started." >&2
  exit 1
fi

qa="$(mktemp -d /tmp/lumina-native-smoke.XXXXXX)"
cleanup() { rm -rf -- "$qa"; }
trap cleanup EXIT
mkdir -m 700 "$qa/home" "$qa/runtime" "$qa/config" "$qa/config/LuminaDesk-Staging" "$qa/cache" "$qa/data"

(cd app; node node_modules/vite/bin/vite.js build --mode staging --outDir "$qa/dist")
cp scripts/fixtures/native-focus-smoke.js "$qa/dist/native-smoke.js"
python3 - "$qa" <<'PY'
from pathlib import Path
import json
import sys

qa = Path(sys.argv[1])
summary = dict(
    active=True, paused=True, elapsedSec=120, kpm=20, cpm=0, keyCount=40,
    typingKeys=40, deleteCount=0, clickCount=0, wheelCount=0, minutes=2,
    charEstimate=16, netInput=16, deleteRate=0, curve=[0.3, 0.8],
)
flags = dict(scene="writing", timelapse=False, posture=False)
checkpoint = dict(
    version=2, startedAt=1765242000000, updatedAt=1765242120000,
    sessionId="isolated-restore-fixture", finishing=True,
    meta=dict(plannedSec=1500, **flags), summary=summary,
)
data = qa / "config/LuminaDesk-Staging"
(data / "session-recovery.json").write_text(json.dumps(checkpoint))
(data / "focus-config.json").write_text(json.dumps(dict(durationMin=25, breakMin=5, countUp=True, **flags)))
index = qa / "dist/index.html"
index.write_text(index.read_text().replace("</body>", '<script defer src="./native-smoke.js"></script></body>'))
PY

# Build into temporary storage so the synthetic harness can never be run from
# the user's normal Cargo target directory or be packaged for release.
config="$(python3 - "$qa" <<'PY'
import json
import sys

print(json.dumps({
    "identifier": "com.luminadesk.desktop.staging",
    "productName": "LuminaDesk Staging",
    "build": {"frontendDist": sys.argv[1] + "/dist", "devUrl": None},
    "bundle": {"active": False},
}))
PY
)"
TAURI_CONFIG="$config" LUMINA_ENV=staging CARGO_TARGET_DIR="$qa/target" \
  cargo build --locked --offline --manifest-path src-tauri/Cargo.toml --bin luminadesk \
  >"$qa/compile.log" 2>&1 || { tail -40 "$qa/compile.log"; exit 1; }

env -i PATH="/usr/bin:/bin" HOME="$qa/home" XDG_RUNTIME_DIR="$qa/runtime" \
  XDG_CONFIG_HOME="$qa/config" XDG_CACHE_HOME="$qa/cache" \
  XDG_DATA_HOME="$qa/data" XDG_STATE_HOME="$qa/data" \
  GSETTINGS_BACKEND=memory NO_AT_BRIDGE=1 GDK_BACKEND=wayland WAYLAND_DISPLAY=lumina-smoke \
  QA_ROOT="$qa" unshare -Un --map-user="$uid" --map-group="$gid" dbus-run-session -- bash -c '
    set -eu
    mutter --headless --wayland --no-x11 --wayland-display="$WAYLAND_DISPLAY" --virtual-monitor 1280x900 >"$QA_ROOT/mutter.log" 2>&1 &
    compositor=$!
    trap "kill $compositor 2>/dev/null || true; wait $compositor 2>/dev/null || true" EXIT
    for i in $(seq 1 50); do
      [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && break
      kill -0 "$compositor" 2>/dev/null || { cat "$QA_ROOT/mutter.log"; exit 2; }
      sleep 0.1
    done
    test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"
    timeout --kill-after=5s 25s "$QA_ROOT/target/debug/luminadesk" >"$QA_ROOT/native.log" 2>&1
  ' >"$qa/session.log" 2>&1 || {
    cat "$qa/session.log" "$qa/mutter.log" "$qa/native.log" >&2 || true
    exit 1
  }

python3 - "$qa" <<'PY'
from pathlib import Path
import json
import sqlite3
import sys

data = Path(sys.argv[1]) / "config/LuminaDesk-Staging"
config = json.loads((data / "focus-config.json").read_text())
assert config["durationMin"] == 42, f"Fixture did not complete; timer progress marker={config['durationMin']}"
with sqlite3.connect(f'file:{data / "luminadesk-staging.sqlite"}?mode=ro', uri=True) as connection:
    ids = [row[0] for row in connection.execute("SELECT id FROM sessions")]
assert len(ids) == 2 and "isolated-restore-fixture" in ids
assert any(row.startswith("live-") for row in ids)
assert not (data / "session-recovery.json").exists()
print("PASS native Tauri timer, SQLite completion and recovery (2 unique rows, no leftover checkpoint)")
PY
