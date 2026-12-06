import { useEffect } from "react";
import type { DayRecord } from "../types";
import {
  formatDateCN,
  formatMinutes,
  sceneById,
  totalsForDay,
  weekdayCN,
} from "../lib/data";
import { Icon } from "./icons";

const endTime = (start: string, minutes: number) => {
  const [h, m] = start.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export function DayDetail({
  day,
  production,
  onClose,
}: {
  day: DayRecord;
  production: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const totals = totalsForDay(day);
  const empty = day.sessions.length === 0;
  return (
    <div className="overlay-scrim" onMouseDown={onClose}>
      <div
        className="day-detail glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label={`${formatDateCN(day.date)} 学习详情`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="day-detail__head">
          <div>
            <span className="eyebrow">DAILY SLICE</span>
            <h2>
              {formatDateCN(day.date)}
              <span>· {weekdayCN(day.date)}</span>
            </h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>

        {empty ? (
          <div className="day-empty">
            <span className="day-empty__icon">
              <Icon name="moon" size={24} />
            </span>
            <h3>这一天留白了</h3>
            <p>没有专注记录。休息也是节奏的一部分。</p>
          </div>
        ) : (
          <>
            <div className="day-hero">
              <div>
                <strong>{Math.floor(day.minutes / 60)}</strong>
                <span>h</span>
                <strong>{day.minutes % 60}</strong>
                <span>m</span>
              </div>
              <p>
                {day.sessions.length} 段专注 · 平均每段{" "}
                {Math.round(day.minutes / day.sessions.length)} 分钟
              </p>
            </div>
            <div className="day-metrics">
              <div>
                <span>有效输入</span>
                <b>{totals.netInput.toLocaleString("zh-CN")}</b>
                <em>字</em>
              </div>
              <div>
                <span>删除修正率</span>
                <b>{(totals.deleteRate * 100).toFixed(1)}</b>
                <em>%</em>
              </div>
              <div>
                <span>{production ? "平均鼠标频率" : "坐姿达标"}</span>
                <b>{production ? totals.cpm : totals.posture}</b>
                <em>{production ? "CPM" : "%"}</em>
              </div>
              <div>
                <span>平均键盘频率</span>
                <b>{totals.kpm}</b>
                <em>KPM</em>
              </div>
            </div>
            <div className="day-sessions">
              <div className="day-sessions__title">
                <span>专注切片</span>
                <span>{formatMinutes(day.minutes)}</span>
              </div>
              {day.sessions.map((session) => {
                const scene = sceneById(session.scene);
                return (
                  <div className="day-session" key={session.id}>
                    <span className="day-session__time">
                      {session.start}
                      <i />
                      {endTime(session.start, session.minutes)}
                    </span>
                    <span className="day-session__main">
                      <b>{scene.name}</b>
                      <span>
                        {session.minutes} 分钟 · 输入{" "}
                        {session.netInput.toLocaleString("zh-CN")} 字
                      </span>
                    </span>
                    <span className="day-session__tag">{session.tag}</span>
                  </div>
                );
              })}
            </div>
            {!production && (
              <button className="lapse-link" type="button">
                <span className="lapse-link__thumb">
                  <Icon name="play" size={13} />
                </span>
                <span>
                  <b>当日延时摄影</b>
                  <small>00:08 · 已本地合成</small>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
