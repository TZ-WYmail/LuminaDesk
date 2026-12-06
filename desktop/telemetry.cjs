const { uIOhook, UiohookKey } = require("uiohook-napi");

const MODIFIERS = new Set([
  UiohookKey.Shift,
  UiohookKey.ShiftRight,
  UiohookKey.Ctrl,
  UiohookKey.CtrlRight,
  UiohookKey.Alt,
  UiohookKey.AltRight,
  UiohookKey.Meta,
  UiohookKey.MetaRight,
  UiohookKey.CapsLock,
]);

const NAVIGATION = new Set([
  UiohookKey.Escape,
  UiohookKey.Tab,
  UiohookKey.Enter,
  UiohookKey.Home,
  UiohookKey.End,
  UiohookKey.PageUp,
  UiohookKey.PageDown,
  UiohookKey.Insert,
  UiohookKey.ArrowLeft,
  UiohookKey.ArrowRight,
  UiohookKey.ArrowUp,
  UiohookKey.ArrowDown,
  UiohookKey.F1,
  UiohookKey.F2,
  UiohookKey.F3,
  UiohookKey.F4,
  UiohookKey.F5,
  UiohookKey.F6,
  UiohookKey.F7,
  UiohookKey.F8,
  UiohookKey.F9,
  UiohookKey.F10,
  UiohookKey.F11,
  UiohookKey.F12,
  UiohookKey.F13,
  UiohookKey.F14,
  UiohookKey.F15,
  UiohookKey.F16,
  UiohookKey.F17,
  UiohookKey.F18,
  UiohookKey.F19,
  UiohookKey.F20,
  UiohookKey.F21,
  UiohookKey.F22,
  UiohookKey.F23,
  UiohookKey.F24,
]);

const DELETES = new Set([UiohookKey.Backspace, UiohookKey.Delete]);

class Telemetry {
  constructor() {
    this.active = false;
    this.paused = false;
    this.hookStarted = false;
    this.pressed = new Set();
    this.events = [];
    this.startTime = 0;
    this.pausedAt = 0;
    this.pausedTotal = 0;
    this.keys = 0;
    this.typing = 0;
    this.deletes = 0;
    this.clicks = 0;
    this.wheels = 0;
    this.minuteKeys = new Map();
    this.minuteClicks = new Map();
    this.handlers = null;
  }

  startHook() {
    if (this.hookStarted) return true;
    try {
      this.handlers = {
        keydown: (event) => this.onKeyDown(event),
        keyup: (event) => this.onKeyUp(event),
        mousedown: (event) => this.onMouseDown(event),
        wheel: (event) => this.onWheel(event),
      };
      uIOhook.on("keydown", this.handlers.keydown);
      uIOhook.on("keyup", this.handlers.keyup);
      uIOhook.on("mousedown", this.handlers.mousedown);
      uIOhook.on("wheel", this.handlers.wheel);
      uIOhook.start();
      this.hookStarted = true;
      return true;
    } catch (error) {
      console.warn("Global input hook unavailable:", error.message);
      this.stopHook();
      return false;
    }
  }

  stopHook() {
    if (!this.hookStarted) return;
    try {
      uIOhook.stop();
    } catch {
      /* ignore */
    }
    if (this.handlers) {
      uIOhook.removeListener("keydown", this.handlers.keydown);
      uIOhook.removeListener("keyup", this.handlers.keyup);
      uIOhook.removeListener("mousedown", this.handlers.mousedown);
      uIOhook.removeListener("wheel", this.handlers.wheel);
    }
    this.handlers = null;
    this.hookStarted = false;
    this.pressed.clear();
  }

  startSession() {
    this.keys = 0;
    this.typing = 0;
    this.deletes = 0;
    this.clicks = 0;
    this.wheels = 0;
    this.events = [];
    this.minuteKeys.clear();
    this.minuteClicks.clear();
    this.pressed.clear();
    this.pausedTotal = 0;
    this.pausedAt = 0;
    this.paused = false;
    this.startTime = Date.now();
    this.active = true;
    const ok = this.startHook();
    if (!ok) this.active = false;
    return { ok, snapshot: this.snapshot() };
  }

  pause() {
    if (!this.active || this.paused) return this.snapshot();
    this.paused = true;
    this.pausedAt = Date.now();
    return this.snapshot();
  }

  resume() {
    if (!this.active || !this.paused) return this.snapshot();
    this.pausedTotal += Date.now() - this.pausedAt;
    this.pausedAt = 0;
    this.paused = false;
    return this.snapshot();
  }

  minuteIndex() {
    return Math.floor(this.elapsedSec() / 60);
  }

  bumpMinute(map) {
    if (!this.active || this.paused) return;
    const minute = this.minuteIndex();
    map.set(minute, (map.get(minute) ?? 0) + 1);
  }

  onKeyDown(event) {
    if (!this.active || this.paused) return;
    const code = event.keycode;
    if (MODIFIERS.has(code)) return;
    if (this.pressed.has(code)) return;
    this.pressed.add(code);
    this.keys += 1;
    this.events.push({ t: Date.now(), type: "key" });
    this.bumpMinute(this.minuteKeys);
    if (DELETES.has(code)) {
      this.deletes += 1;
    } else if (!NAVIGATION.has(code)) {
      this.typing += 1;
    }
  }

  onKeyUp(event) {
    this.pressed.delete(event.keycode);
  }

  onMouseDown() {
    if (!this.active || this.paused) return;
    this.clicks += 1;
    this.events.push({ t: Date.now(), type: "click" });
    this.bumpMinute(this.minuteClicks);
  }

  onWheel() {
    if (!this.active || this.paused) return;
    this.wheels += 1;
    this.events.push({ t: Date.now(), type: "wheel" });
  }

  elapsedSec() {
    if (!this.active) return 0;
    const end = this.paused ? this.pausedAt : Date.now();
    return Math.max(
      0,
      Math.round((end - this.startTime - this.pausedTotal) / 1000),
    );
  }

  snapshot() {
    if (!this.active) {
      return {
        active: false,
        paused: false,
        elapsedSec: 0,
        kpm: 0,
        cpm: 0,
        keyCount: this.keys,
        typingKeys: this.typing,
        deleteCount: this.deletes,
        clickCount: this.clicks,
        wheelCount: this.wheels,
      };
    }
    const cutoff = Date.now() - 60_000;
    this.events = this.events.filter((event) => event.t >= cutoff);
    const keys = this.events.filter((event) => event.type === "key").length;
    const clicks = this.events.filter((event) => event.type === "click").length;
    const wheels = this.events.filter((event) => event.type === "wheel").length;
    return {
      active: this.active,
      paused: this.paused,
      elapsedSec: this.elapsedSec(),
      kpm: keys,
      cpm: clicks + Math.round(wheels * 0.5),
      keyCount: this.keys,
      typingKeys: this.typing,
      deleteCount: this.deletes,
      clickCount: this.clicks,
      wheelCount: this.wheels,
    };
  }

  curve(points = 24) {
    const minutes = Math.max(1, Math.ceil(this.elapsedSec() / 60));
    const values = [];
    for (let minute = 0; minute < minutes; minute += 1) {
      values.push(this.minuteKeys.get(minute) ?? 0);
    }
    if (values.length > points) {
      const bucketSize = values.length / points;
      const sampled = [];
      for (let bucket = 0; bucket < points; bucket += 1) {
        const start = Math.floor(bucket * bucketSize);
        const end = Math.max(start + 1, Math.floor((bucket + 1) * bucketSize));
        const slice = values.slice(start, end);
        sampled.push(slice.reduce((sum, value) => sum + value, 0) / slice.length);
      }
      return sampled;
    }
    while (values.length < 8) values.push(0);
    const max = Math.max(...values, 1);
    return values.map((value) => Number((value / max).toFixed(3)));
  }

  buildSummary() {
    const snapshot = this.snapshot();
    const effectiveMinutes = Math.max(60, snapshot.elapsedSec) / 60;
    const avgKpm = Math.round(this.keys / effectiveMinutes);
    const avgCpm = Math.round((this.clicks + this.wheels * 0.5) / effectiveMinutes);
    const charEstimate = Math.round(this.typing / 2.5);
    const netInput = Math.max(0, charEstimate - this.deletes);
    const deleteRate =
      this.deletes / Math.max(1, charEstimate + this.deletes);
    return {
      ...snapshot,
      active: false,
      paused: false,
      kpm: avgKpm,
      cpm: avgCpm,
      minutes: Math.max(1, Math.round(snapshot.elapsedSec / 60)),
      charEstimate,
      netInput,
      deleteRate: Number(deleteRate.toFixed(3)),
      curve: this.curve(),
    };
  }

  stop() {
    const summary = this.buildSummary();
    this.active = false;
    this.paused = false;
    this.stopHook();
    return summary;
  }
}

module.exports = { Telemetry };
