import { useEffect, useMemo } from "react";
import type { DayRecord, Session, TodoItem } from "../types";
import {
  dateKey,
  formatDateCN,
  formatMinuteOfDay,
  formatMinutes,
  sceneById,
  synthesizeSessionCurve,
  totalsForDay,
  weekdayCN,
} from "../lib/data";
import { Icon } from "./icons";
import { Sparkline } from "./Sparkline";
import { TodayRhythmChart } from "./TodayRhythmChart";

const endTime = (start: string, minutes: number) => {
  const [h, m] = start.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export function DayDetail({
  day,
  days,
  todos = [],
  production,
  onSelectDay,
  onOpenSessionRecap,
  onPlayTimelapse,
  onClose,
}: {
  day: DayRecord;
  days?: DayRecord[];
  todos?: TodoItem[];
  production: boolean;
  onSelectDay?: (next: DayRecord) => void;
  onOpenSessionRecap?: (session: Session) => void;
  onPlayTimelapse?: (session: Session) => void;
  onClose: () => void;
}) {
  const currentIdx = useMemo(
    () => (days ? days.findIndex((item) => item.key === day.key) : -1),
    [day.key, days],
  );
  const prevDay = days && currentIdx > 0 ? days[currentIdx - 1] : null;
  const nextDay =
    days && currentIdx >= 0 && currentIdx < days.length - 1
      ? days[currentIdx + 1]
      : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && prevDay && onSelectDay) {
        onSelectDay(prevDay);
      } else if (event.key === "ArrowRight" && nextDay && onSelectDay) {
        onSelectDay(nextDay);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [nextDay, onClose, onSelectDay, prevDay]);

  const totals = totalsForDay(day);
  const dayTodos = useMemo(
    () => todos.filter((t) => !t.deleted && t.dateKey === day.key),
    [day.key, todos],
  );
  const empty = day.sessions.length === 0 && dayTodos.length === 0;
  const isToday = day.key === dateKey(new Date());

  return (
    <div className="overlay-scrim" onMouseDown={onClose}>
      <div
        className="day-detail day-detail--v15 glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label={`${formatDateCN(day.date)} 学习数据回顾`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="day-detail__head">
          <div>
            <span className="eyebrow">DATA REVIEW · 学习数据回顾</span>
            <h2>
              {formatDateCN(day.date)}
              <span>
                · {weekdayCN(day.date)}
                {isToday ? " · 今天" : ""}
              </span>
            </h2>
          </div>

          <div className="day-detail__nav">
            {onSelectDay && (
              <>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  disabled={!prevDay}
                  onClick={() => prevDay && onSelectDay(prevDay)}
                  title="前一天 (←)"
                  aria-label="前一天"
                >
                  <Icon name="chevron-left" size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  disabled={!nextDay}
                  onClick={() => nextDay && onSelectDay(nextDay)}
                  title="后一天 (→)"
                  aria-label="后一天"
                >
                  <Icon name="chevron-right" size={15} />
                </button>
              </>
            )}
            <button className="icon-btn icon-btn--sm" onClick={onClose} aria-label="关闭">
              <Icon name="close" size={15} />
            </button>
          </div>
        </header>

        {empty ? (
          <div className="day-empty">
            <span className="day-empty__icon">
              <Icon name="moon" size={24} />
            </span>
            <h3>这一天留白了</h3>
            <p>当天没有专注与待办记录。休息也是长期节奏的一部分。</p>
          </div>
        ) : (
          <div className="day-detail__scroll">
            <div className="day-hero">
              <div>
                <strong>{Math.floor(day.minutes / 60)}</strong>
                <span>h</span>
                <strong>{day.minutes % 60}</strong>
                <span>m</span>
              </div>
              <p>
                {day.sessions.length} 段专注
                {day.sessions.length > 0
                  ? ` · 均长 ${Math.round(day.minutes / day.sessions.length)} 分钟`
                  : ""}
                {dayTodos.length > 0
                  ? ` · 待办 ${dayTodos.filter((t) => t.done).length}/${dayTodos.length}`
                  : ""}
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
                <span>{production && totals.posture === 0 ? "平均鼠标频率" : "坐姿达标"}</span>
                <b>{production && totals.posture === 0 ? totals.cpm : totals.posture}</b>
                <em>{production && totals.posture === 0 ? "CPM" : "%"}</em>
              </div>
              <div>
                <span>平均键盘频率</span>
                <b>{totals.kpm}</b>
                <em>KPM</em>
              </div>
            </div>

            {day.sessions.length > 0 && (
              <div className="day-rhythm-wrap">
                <TodayRhythmChart
                  sessions={day.sessions}
                  isToday={isToday}
                  variant="detail"
                  title="当日轨迹 · 输入频率分布"
                  onSelectSession={(sessionId) => {
                    const found = day.sessions.find((s) => s.id === sessionId);
                    if (found && onOpenSessionRecap) onOpenSessionRecap(found);
                  }}
                />
              </div>
            )}

            {day.sessions.length > 0 && (
              <div className="day-sessions">
                <div className="day-sessions__title">
                  <span>专注切片明细（点击可查看单轮复盘）</span>
                  <span>{formatMinutes(day.minutes)}</span>
                </div>
                {day.sessions.map((session) => {
                  const scene = sceneById(session.scene);
                  const curve = synthesizeSessionCurve(session);
                  const hasTimelapse =
                    Boolean(session.timelapsePath) ||
                    (session.timelapseFrames ?? 0) > 0 ||
                    !production;
                  return (
                    <div className="day-session day-session--rich" key={session.id}>
                      <span className="day-session__time">
                        {session.start}
                        <i />
                        {endTime(session.start, session.minutes)}
                      </span>
                      <span className="day-session__main">
                        <b>
                          {scene.name}
                          <em className="day-session__inline-tag">{session.tag}</em>
                        </b>
                        <span>
                          {session.minutes} 分钟 · 输入{" "}
                          {session.netInput.toLocaleString("zh-CN")} 字 ·{" "}
                          {session.kpm} KPM
                        </span>
                      </span>
                      <span className="day-session__spark" aria-hidden="true">
                        <Sparkline data={curve} width={56} height={18} />
                      </span>
                      <div className="day-session__actions">
                        {hasTimelapse && onPlayTimelapse && (
                          <button
                            type="button"
                            className="day-mini-btn"
                            title="播放本段桌面延时摄影"
                            onClick={() => onPlayTimelapse(session)}
                          >
                            <Icon name="camera" size={12} />
                            延时
                          </button>
                        )}
                        {onOpenSessionRecap && (
                          <button
                            type="button"
                            className="day-mini-btn day-mini-btn--accent"
                            title="打开本段专注复盘报告"
                            onClick={() => onOpenSessionRecap(session)}
                          >
                            复盘
                            <Icon name="chevron-right" size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {dayTodos.length > 0 && (
              <div className="day-todos-review">
                <div className="day-sessions__title">
                  <span>当日待办与日程</span>
                  <span>
                    已完成 {dayTodos.filter((t) => t.done).length} / {dayTodos.length}
                  </span>
                </div>
                {dayTodos.map((todo) => (
                  <div
                    key={todo.id}
                    className={`day-todo-row ${todo.done ? "is-done" : ""}`}
                  >
                    <span className="day-todo-row__dot">
                      {todo.done ? <Icon name="check" size={10} /> : null}
                    </span>
                    <span className="day-todo-row__title">{todo.title}</span>
                    {todo.startMin != null && todo.endMin != null && (
                      <span className="day-todo-row__slot">
                        {formatMinuteOfDay(todo.startMin)}–
                        {formatMinuteOfDay(todo.endMin)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
