import { useEffect, useState } from "react";
import type { Session } from "../types";
import {
  dateKey,
  formatClock,
  formatMinutes,
  sceneById,
} from "../lib/data";
import { Icon } from "./icons";
import { Sparkline } from "./Sparkline";

export function DesktopWidget() {
  const [state, setState] = useState<WidgetState | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);

  useEffect(() => {
    const api = window.luminaDesktop;
    if (!api) return;
    let alive = true;

    const pull = async () => {
      try {
        const next = await api.getWidgetState();
        if (alive) setState(next);
      } catch {
        /* widget stays on last snapshot */
      }
    };
    const pullSessions = async () => {
      try {
        const rows = await api.listSessions();
        if (alive) setSessions(rows as unknown as Session[]);
      } catch {
        /* no history yet */
      }
    };

    void pull();
    void pullSessions();
    const stateTimer = window.setInterval(pull, 1000);
    const sessionTimer = window.setInterval(pullSessions, 5000);
    return () => {
      alive = false;
      window.clearInterval(stateTimer);
      window.clearInterval(sessionTimer);
    };
  }, []);

  const openMain = () => window.luminaDesktop?.openMain();

  const today = dateKey(new Date());
  const todaySessions = sessions.filter((session) => session.dateKey === today);
  const todayMinutes = todaySessions.reduce(
    (total, session) => total + session.minutes,
    0,
  );
  const todayNet = todaySessions.reduce(
    (total, session) => total + session.netInput,
    0,
  );
  const todayKpm = todayMinutes
    ? Math.round(
        todaySessions.reduce(
          (total, session) => total + session.kpm * session.minutes,
          0,
        ) / todayMinutes,
      )
    : 0;

  const active = Boolean(state?.active);
  const planned = state?.plannedSec ?? 0;
  const elapsed = state?.elapsedSec ?? 0;
  const remaining = planned > 0 ? Math.max(0, planned - elapsed) : elapsed;
  const progress = planned > 0 ? Math.min(1, elapsed / planned) : 0;
  const scene = sceneById((state?.scene ?? "writing") as never);

  return (
    <button
      type="button"
      className="desktop-widget"
      onClick={openMain}
      aria-label="打开澄镜专注主界面"
    >
      <header className="dw-head">
        <span className="dw-mark">
          <Icon name="sparkles" size={18} />
        </span>
        <div className="dw-brand">
          <b>澄镜专注</b>
          <small>LUMINA DESK · DESKTOP</small>
        </div>
        <span className={`dw-status ${active ? "is-active" : ""}`}>
          <i />
          {active ? (state?.paused ? "已暂停" : "专注中") : "今日"}
        </span>
      </header>

      {active ? (
        <>
          <div className="dw-time">
            {formatClock(remaining)}
            <span>{planned > 0 ? "剩余" : "已专注"}</span>
          </div>
          <div className="dw-scene">
            {scene.name} · 本地记录
            {state?.paused ? " · 已暂停" : ""}
          </div>
          <div className="dw-progress">
            <i style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <div className="dw-grid">
            <div>
              <span>有效输入</span>
              <b>{state?.netInput ?? 0}</b>
              <em>字</em>
            </div>
            <div>
              <span>KPM</span>
              <b>{state?.kpm ?? 0}</b>
            </div>
            <div>
              <span>CPM</span>
              <b>{state?.cpm ?? 0}</b>
            </div>
          </div>
          <div className="dw-chart">
            <span>输入节奏</span>
            <Sparkline data={state?.curve ?? []} width={390} height={38} />
          </div>
        </>
      ) : (
        <>
          <div className="dw-idle">
            <span>今天已经专注</span>
            <b>{formatMinutes(todayMinutes)}</b>
          </div>
          <div className="dw-grid">
            <div>
              <span>有效输入</span>
              <b>{todayNet}</b>
              <em>字</em>
            </div>
            <div>
              <span>平均 KPM</span>
              <b>{todayKpm}</b>
            </div>
            <div>
              <span>专注段</span>
              <b>{todaySessions.length}</b>
            </div>
          </div>
          <p className="dw-hint">点击打开主界面 · 开始一段专注</p>
        </>
      )}

      <footer className="dw-foot">
        <span>
          <i className="rec-dot" />
          桌面小组件 · 置底显示
        </span>
        <span>点击打开</span>
      </footer>
    </button>
  );
}
