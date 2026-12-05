import { useMemo, useState, type ReactNode } from "react";
import type { DayRecord, FocusConfig, SceneId } from "../types";
import {
  formatClock,
  formatDateCN,
  formatMinutes,
  greeting,
  SCENES,
  sceneById,
  streakDays,
  totalsForDay,
  weekTotals,
  weekdayCN,
  type HeatCell,
} from "../lib/data";
import { BrandMark, Icon } from "./icons";
import { TimerRing } from "./TimerRing";
import { Toggle } from "./Toggle";
import { StudyHeatmap, KeyboardHeatmap } from "./Heatmaps";
import { DayDetail } from "./DayDetail";
import { Sparkline } from "./Sparkline";

const SCENE_ICON: Record<SceneId, "code" | "book" | "pen"> = {
  writing: "code",
  reading: "book",
  paper: "pen",
};

function compactDuration(minutes: number) {
  if (minutes < 60) return { h: 0, m: minutes };
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

export function Dashboard({
  days,
  config,
  production,
  onChangeConfig,
  onStart,
  onOpenSettings,
  onPreviewRecap,
  overlay,
}: {
  days: DayRecord[];
  config: FocusConfig;
  production: boolean;
  onChangeConfig: (patch: Partial<FocusConfig>) => void;
  onStart: () => void;
  onOpenSettings: () => void;
  onPreviewRecap: () => void;
  overlay?: ReactNode;
}) {
  const [heatTab, setHeatTab] = useState<"study" | "input">("study");
  const [selectedDay, setSelectedDay] = useState<DayRecord | null>(null);
  const today = days[days.length - 1];
  const totals = totalsForDay(today);
  const week = weekTotals(days);
  const streak = streakDays(days);
  const duration = compactDuration(totals.minutes);
  const now = new Date();
  const nowPercent = Math.min(
    100,
    Math.max(0, ((now.getHours() * 60 + now.getMinutes() - 360) / 1080) * 100),
  );
  const scene = sceneById(config.scene);
  const emptyYear = days.every((day) => day.minutes === 0);

  const selectedCellKey = selectedDay?.key;
  const bestHour = useMemo(() => {
    const sessions = days.slice(-7).flatMap((day) => day.sessions);
    if (!sessions.length) return null;
    const counts = new Map<number, number>();
    sessions.forEach((session) => {
      const hour = Number(session.start.slice(0, 2));
      counts.set(hour, (counts.get(hour) ?? 0) + session.minutes);
    });
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return `${String(best[0]).padStart(2, "0")}:00`;
  }, [days]);

  const handleCell = (cell: HeatCell) => {
    const record = days.find((day) => day.key === cell.key);
    if (record) setSelectedDay(record);
  };

  const changeDuration = (delta: number) => {
    const next = Math.min(120, Math.max(5, config.durationMin + delta));
    onChangeConfig({ durationMin: next, countUp: false });
  };

  const changeBreak = (delta: number) => {
    const next = Math.min(30, Math.max(1, config.breakMin + delta));
    onChangeConfig({ breakMin: next });
  };

  const presets = [25, 50, 90];

  return (
    <div className="widget glass" role="region" aria-label="澄镜专注总览">
      <header className="widget-top">
        <div className="brand">
          <BrandMark size={32} />
          <div className="brand-copy">
            <span className="brand-cn">澄镜专注</span>
            <span className="brand-en">LUMINA DESK</span>
          </div>
        </div>
        <div className="top-right">
          <div className="top-date">
            <span>
              {formatDateCN(today.date)} · {weekdayCN(today.date)}
            </span>
            <span className="streak">
              {streak > 0 ? (
                <>
                  <Icon name="flame" size={12} />
                  连续 {streak} 天
                </>
              ) : (
                <>
                  <Icon name="sparkles" size={12} />
                  今天开始
                </>
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            onClick={onOpenSettings}
            aria-label="打开外观与隐私设置"
            title="外观与隐私设置"
          >
            <Icon name="settings" size={17} />
          </button>
        </div>
      </header>

      <div className="dash-main">
        <section className="dash-left">
          <div className="hello">
            <span className="eyebrow">
              <i className="pulse-dot" />
              YOUR QUIET HOURS
            </span>
            <h1>
              {greeting(now)}
              {production ? "" : "，林深"}
              <span className="hello__dot">.</span>
            </h1>
            <p>
              {emptyYear ? (
                <>还没有第一段记录。选一个场景，从 25 分钟开始。</>
              ) : (
                <>
                  今天有 <b>{formatMinutes(totals.minutes)}</b> 交给了真正重要的事。
                </>
              )}
            </p>
          </div>

          <div className="stat-grid">
            <article className="stat">
              <div className="stat__label">
                <Icon name="clock" size={13} />
                今日专注
              </div>
              <div className="stat__value">
                {duration.h > 0 && (
                  <>
                    {duration.h}
                    <em>h</em>
                  </>
                )}
                {duration.m}
                <em>m</em>
              </div>
              <div className="stat__foot">本周 {formatMinutes(week.current)}</div>
            </article>
            <article className="stat">
              <div className="stat__label">
                <Icon name="keyboard" size={13} />
                有效输入
              </div>
              <div className="stat__value">
                {totals.netInput.toLocaleString("zh-CN")}
                <em>字</em>
              </div>
              <div className="stat__foot">
                修正率 {(totals.deleteRate * 100).toFixed(1)}%
              </div>
            </article>
            {production ? (
              <article className="stat stat--spark">
                <div className="stat__label">
                  <Icon name="keyboard" size={13} />
                  平均 KPM
                </div>
                <div className="stat__value">
                  {totals.kpm || 0}
                  <em>键/分</em>
                </div>
                <div className="stat__foot">CPM {totals.cpm || 0}</div>
              </article>
            ) : (
              <article className="stat stat--spark">
                <div className="stat__label">
                  <Icon name="posture" size={13} />
                  坐姿达标
                </div>
                <div className="stat__value">
                  {totals.posture}
                  <em>%</em>
                </div>
                <div className="stat__foot">
                  <Sparkline
                    data={[62, 68, 66, 74, 79, 76, 84, 88, totals.posture || 80]}
                    width={58}
                    height={18}
                  />
                </div>
              </article>
            )}
          </div>

          <div className="panel heat-panel">
            <div className="panel-head">
              <div>
                <h2>
                  {heatTab === "study" ? "专注日历" : "输入热力"}
                  <span className="panel-head__meta">
                    {heatTab === "study" ? "近 32 周" : "键盘与节律"}
                  </span>
                </h2>
                <p>
                  {heatTab === "study"
                    ? bestHour
                      ? `最专注的时段在 ${bestHour} 附近`
                      : "完成第一段专注后生成"
                    : "键位频次仅计数，不记录任何字符"}
                </p>
              </div>
              {!production && (
                <div className="seg-tabs" role="tablist" aria-label="热力图类型">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={heatTab === "study"}
                    className={heatTab === "study" ? "is-active" : ""}
                    onClick={() => setHeatTab("study")}
                  >
                    专注
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={heatTab === "input"}
                    className={heatTab === "input" ? "is-active" : ""}
                    onClick={() => setHeatTab("input")}
                  >
                    键盘
                  </button>
                </div>
              )}
            </div>
            {production ? (
              emptyYear ? (
                <div className="heat-empty">
                  <span className="heat-empty__icon">
                    <Icon name="sparkles" size={17} />
                  </span>
                  <div>
                    <b>还没有专注记录</b>
                    <p>完成第一段 25 分钟专注，这里会点亮第一格。</p>
                  </div>
                </div>
              ) : (
                <StudyHeatmap
                  days={days}
                  selectedKey={selectedCellKey}
                  onSelect={handleCell}
                />
              )
            ) : heatTab === "study" ? (
              <StudyHeatmap
                days={days}
                selectedKey={selectedCellKey}
                onSelect={handleCell}
              />
            ) : (
              <KeyboardHeatmap days={days} />
            )}
          </div>

          <div className="day-track">
            <div className="day-track__head">
              <span>今日轨迹</span>
              <span>
                {today.sessions.length} 段 ·{" "}
                {today.sessions.length
                  ? `${today.sessions[0].start} 开始`
                  : "还没有开始"}
              </span>
            </div>
            <div className="day-track__rail">
              {today.sessions.map((session) => {
                const [h, m] = session.start.split(":").map(Number);
                const start = h * 60 + m;
                const left = Math.max(0, ((start - 360) / 1080) * 100);
                const width = Math.min(
                  100 - left,
                  (session.minutes / 1080) * 100,
                );
                return (
                  <button
                    key={session.id}
                    type="button"
                    className="day-track__segment"
                    style={{ left: `${left}%`, width: `${Math.max(1.4, width)}%` }}
                    title={`${session.start} · ${session.minutes} 分钟 · ${sceneById(session.scene).name}`}
                    onClick={() => setSelectedDay(today)}
                  />
                );
              })}
              <span className="day-track__now" style={{ left: `${nowPercent}%` }}>
                <i />
              </span>
            </div>
            <div className="day-track__axis" aria-hidden="true">
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
          </div>
        </section>

        <aside className="setup">
          <div className="setup-head">
            <h2>开始专注</h2>
            <span>SESSION SETUP</span>
          </div>

          <div className="setup-timer">
            <TimerRing progress={config.countUp ? 0.32 : 0.015} size={116} stroke={3}>
              <span className="setup-time">
                {config.countUp ? "00:00" : formatClock(config.durationMin * 60)}
              </span>
              <span className="setup-time__label">
                {config.countUp ? "正计时" : "专注时长"}
              </span>
            </TimerRing>
          </div>

          <div className="preset-row" role="group" aria-label="专注时长预设">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                className={
                  !config.countUp && config.durationMin === preset ? "is-active" : ""
                }
                onClick={() =>
                  onChangeConfig({ durationMin: preset, countUp: false })
                }
              >
                {preset}
                <small>min</small>
              </button>
            ))}
            <button
              type="button"
              className={config.countUp ? "is-active" : ""}
              onClick={() => onChangeConfig({ countUp: true })}
              title="正计时，不设结束时间"
            >
              ∞
              <small>正计时</small>
            </button>
          </div>

          <div className="field-row">
            <div className="field">
              <span>专注</span>
              <button
                type="button"
                className="step-btn"
                onClick={() => changeDuration(-5)}
                aria-label="减少专注时长"
              >
                <Icon name="minus" size={12} />
              </button>
              <b>{config.durationMin}</b>
              <button
                type="button"
                className="step-btn"
                onClick={() => changeDuration(5)}
                aria-label="增加专注时长"
              >
                <Icon name="plus" size={12} />
              </button>
              <span className="field__unit">min</span>
            </div>
            <i className="field-divider" />
            <div className="field">
              <span>休息</span>
              <button
                type="button"
                className="step-btn"
                onClick={() => changeBreak(-1)}
                aria-label="减少休息时长"
              >
                <Icon name="minus" size={12} />
              </button>
              <b>{config.breakMin}</b>
              <button
                type="button"
                className="step-btn"
                onClick={() => changeBreak(1)}
                aria-label="增加休息时长"
              >
                <Icon name="plus" size={12} />
              </button>
              <span className="field__unit">min</span>
            </div>
          </div>

          <div className="scene-grid" role="group" aria-label="学习场景">
            {SCENES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`scene-card ${config.scene === item.id ? "is-active" : ""}`}
                onClick={() => onChangeConfig({ scene: item.id })}
              >
                <span className="scene-card__icon">
                  <Icon name={SCENE_ICON[item.id]} size={17} />
                </span>
                <span className="scene-card__name">{item.name}</span>
                <span className="scene-card__en">{item.en}</span>
              </button>
            ))}
          </div>
          <p className="scene-note">
            <i />
            {scene.hint}
            <span>
              {production
                ? "真实键鼠频率 · 仅计数，不保存任何字符"
                : config.scene === "writing"
                  ? "3 分钟滑动均值低于基准 25% 时轻提醒"
                  : config.scene === "reading"
                    ? "关闭键频提醒，只监测离座与滚动"
                    : "完全关闭键鼠掉频提醒"}
            </span>
          </p>

          {production && (
            <div className="capture-ready">
              <span className="capture-ready__dot" />
              <div>
                <b>本地记录已就绪</b>
                <span>全局键鼠计数 · SQLite · 无网络请求</span>
              </div>
            </div>
          )}

          {!production && (
          <div className="toggle-stack">
            <div className="toggle-row">
              <span className="toggle-row__icon">
                <Icon name="camera" size={15} />
              </span>
              <div className="toggle-row__copy">
                <b>桌面延时摄影</b>
                <span>30 秒 / 帧 · 本地合成</span>
              </div>
              <Toggle
                checked={config.timelapse}
                onChange={(timelapse) => onChangeConfig({ timelapse })}
                label="桌面延时摄影"
              />
            </div>
            <div className="toggle-row">
              <span className="toggle-row__icon">
                <Icon name="posture" size={15} />
              </span>
              <div className="toggle-row__copy">
                <b>实时坐姿监测</b>
                <span>端侧推理 · 画面不落盘</span>
              </div>
              <Toggle
                checked={config.posture}
                onChange={(posture) => onChangeConfig({ posture })}
                label="实时坐姿监测"
              />
            </div>
          </div>
          )}

          <button className="start-btn" type="button" onClick={onStart}>
            <span>开始学习</span>
            <span className="start-btn__icon">
              <Icon name="arrow-right" size={18} />
            </span>
          </button>
          <p className="start-hint">
            <kbd>Alt</kbd>
            <kbd>Shift</kbd>
            <kbd>G</kbd>
            鼠标穿透 · 拖到边缘自动吸附
          </p>
        </aside>
      </div>

      <footer className="widget-foot">
        <span className="privacy-note">
          <i className="privacy-dot" />
          {production
            ? "数据仅存本机 SQLite · 无明文字符 · 无网络请求"
            : "数据仅存本机 · 无明文字符 · 本地存储"}
        </span>
        {!production && (
          <button type="button" onClick={onPreviewRecap}>
            <Icon name="sparkles" size={13} />
            查看 AI 复盘示例
            <Icon name="chevron-right" size={13} />
          </button>
        )}
      </footer>

      {selectedDay && (
        <DayDetail
          day={selectedDay}
          production={production}
          onClose={() => setSelectedDay(null)}
        />
      )}

      {overlay}
    </div>
  );
}
