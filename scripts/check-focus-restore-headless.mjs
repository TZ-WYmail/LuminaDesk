import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Usage: node scripts/check-focus-restore-headless.mjs /path/to/staging/dist
// Uses the real built UI with synthetic bridge responses, not a native Tauri process.
const dir = resolve(process.argv[2] ?? "app/dist-staging");
const originalIndex = await readFile(join(dir, "index.html"), "utf8");
const profile = await mkdtemp(join(tmpdir(), "lumina-chrome-qa-"));
const browserBin = process.env.CHROME_BIN ?? "google-chrome";

function fixture() {
  window.__TAURI__ = {};
  const timer = new URLSearchParams(location.search).get("view") === "timer";
  const startedAt = 1765242000000;
  const summary = {
    active: true, paused: true, elapsedSec: 120, kpm: 45, cpm: 1, keyCount: 90,
    typingKeys: 80, deleteCount: 2, clickCount: 2, wheelCount: 0,
    minutes: 2, charEstimate: 32, netInput: 30, deleteRate: 0.05, curve: [0.8, 0.9],
  };
  const recovery = {
    version: 2, startedAt, updatedAt: startedAt + 120000,
    finishing: true, meta: { scene: "writing", plannedSec: 1500, timelapse: false, posture: false },
    summary,
  };
  const payload = {
    ...summary, plannedSec: 1500, scene: "writing", postureScore: 0, postureAlerts: 0, orbitDistance: 0,
    session: { id: "fixture", scene: "writing", dateKey: "2025-12-09", start: "09:00", minutes: 2 },
  };
  const focusState = {
    ...summary, mode: "focusing", paused: false, scene: "writing", durationMin: 25, breakMin: 5,
    countUp: false, timelapseEnabled: false, postureEnabled: false, plannedSec: 1500, restTotalSec: 300,
    restElapsedSec: 0, driftAlert: false, ghost: false, latestFinished: null,
  };
  let focus = focusState;
  let restored = false;
  let saveCalls = 0;
  let discardCalls = 0;
  let finishCalls = 0;
  let updateChecks = 0;
  const listeners = new Set();
  const publish = (next) => {
    focus = next;
    listeners.forEach((callback) => callback(next));
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  window.luminaDesktop = {
    supportsDesktopWidget: true,
    getAppInfo: async () => ({ mode: "staging", version: "1.6.4", platform: "linux" }),
    getDesktopState: async () => timer ? focus : { ...focus, mode: "idle" },
    getRecovery: async () => restored ? null : recovery,
    clearRecovery: async () => { discardCalls += 1; return true; },
    listSessions: async () => [],
    enterCompact: () => {},
    exitCompact: () => {},
    onFocusState: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
    checkAppUpdate: async () => { updateChecks += 1; throw Error("must not auto-check in staging"); },
    saveRecovery: async (key) => {
      if (key !== startedAt) throw Error("wrong recovery identity");
      saveCalls += 1;
      await wait(80);
      if (saveCalls === 1) throw Error("synthetic SQLite write rejection");
      restored = true;
      return payload;
    },
    finishFocus: async () => {
      finishCalls += 1;
      if (finishCalls === 1) {
        publish({ ...focusState, paused: true, finishSaveFailed: true });
        throw Error("synthetic SQLite write rejection");
      }
      publish({ ...focusState, mode: "idle" });
      return payload;
    },
  };
  const matches = async (predicate, label) => {
    for (let i = 0; i < 80; i += 1) {
      const result = predicate();
      if (result) return result;
      await wait(25);
    }
    throw Error(label);
  };
  const output = document.createElement("pre");
  output.id = "headless-check";
  output.hidden = true;
  output.textContent = "PENDING";
  window.addEventListener("load", async () => {
    document.body.append(output);
    try {
      if (timer) {
        const first = await matches(
          () => document.querySelector('[aria-label="结束本轮并保存"]'), "timer finish control missing"
        );
        first.click();
        const retry = await matches(
          () => document.querySelector('[aria-label="重试保存专注记录"]'), "timer retry control missing"
        );
        if (!document.body.textContent.includes("保存失败 · 点击结束重试")) throw Error("timer retry message missing");
        retry.click();
        await matches(() => document.querySelector(".tw-start-btn"), "timer did not return to idle");
        if (finishCalls !== 2) throw Error("timer finish did not make exactly two calls");
      } else {
        const save = () => document.querySelector(".recovery-actions .primary-btn");
        const first = await matches(save, "recovery button not shown");
        first.click();
        first.click();
        await matches(
          () => document.body.textContent.includes("恢复记录保存失败") && save() && !save().disabled,
          "failed restore did not keep the recovery prompt"
        );
        if (saveCalls !== 1 || discardCalls !== 0) throw Error("duplicate submit or stale clear after failure");
        save().click();
        await matches(
          () => !save() && document.body.textContent.includes("专注记录已保存"),
          "successful restore did not close the prompt and confirm save"
        );
        if (saveCalls !== 2 || discardCalls !== 0) throw Error("expected one retry, no explicit clear");
        // The production auto-check delay is 3.5 seconds after mount.
        await wait(3700);
        if (updateChecks !== 0) throw Error("staging performed an automatic update check");
      }
      output.textContent = timer ? "PASS timer retry" : "PASS restore retry and staging auto-update disabled";
    } catch (error) {
      output.textContent = "FAIL " + String(error);
    }
  }, { once: true });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'");
    res.end(originalIndex.replace("<head>", "<head><script>(" + fixture.toString() + ")()</script>"));
    return;
  }
  if (!/^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(join(dir, url.pathname.slice(1)));
    const type = url.pathname.endsWith(".js") ? "text/javascript" :
      url.pathname.endsWith(".css") ? "text/css" : "application/octet-stream";
    res.writeHead(200, { "Content-Type": type }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

async function browserCase(query, expected) {
  const env = { ...process.env, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile };
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  delete env.DBUS_SESSION_BUS_ADDRESS;
  const args = [
    "--headless=new", "--disable-background-networking", "--disable-extensions",
    "--disable-component-update", "--disable-sync", "--no-first-run", "--no-default-browser-check",
    "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--user-data-dir=" + profile, "--virtual-time-budget=10000", "--dump-dom",
    "http://127.0.0.1:" + server.address().port + "/" + query,
  ];
  const child = spawn(browserBin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const out = [];
  const err = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stderr.on("data", (chunk) => err.push(chunk));
  const status = await new Promise((done, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error("Chrome fixture timed out")); }, 25000);
    child.on("error", (error) => { clearTimeout(timeout); reject(error); });
    child.on("close", (code) => { clearTimeout(timeout); done(code); });
  });
  assert.equal(status, 0, Buffer.concat(err).toString());
  const dom = Buffer.concat(out).toString();
  const result = dom.match(/<pre id="headless-check" hidden="">([^<]+)<\/pre>/)?.[1];
  assert.equal(result, expected, dom.slice(0, 650) + " | " + dom.slice(-1200) + " | " + Buffer.concat(err).toString().slice(-1100));
  console.log(result);
}

try {
  await browserCase("?view=timer", "PASS timer retry");
  await browserCase("", "PASS restore retry and staging auto-update disabled");
} finally {
  server.close();
  await rm(profile, { recursive: true, force: true });
}
