import { useEffect, useMemo, useState } from "react";
import type {
  DayRecord,
  FocusConfig,
  KpmGameSkin,
  SceneId,
  Session,
  TimerDisplayMode,
  TodoItem,
} from "../types";
import {
  countUpMilestones,
  formatEstimatedEndTime,
  formatFuzzyClock,
  resolveTimerFlowState,
  TIMER_MODE_LABELS,
} from "../lib/timerDisplay";
import { skinUnitLabel } from "../lib/kpmGame";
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
import { TodayRhythmChart } from "./TodayRhythmChart";
import { TodoSchedulePanel } from "./TodoSchedulePanel";
import { TimelapseModal } from "./TimelapseModal";
import { CompanionArcade } from "./CompanionArcade";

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
  todos,
  config,
  production,
  desktopState,
  webFocusing = false,
  syncConfig,
  requestedDayKey,
  timerDisplayMode = "classic",
  lowPower = true,
  postureRevision = 0,
  kpmGameEnabled = true,
  kpmGameSkin = "orbit",
  availableUpdate = null,
  onSelectKpmSkin,
  onCycleTimerMode,
  onClearRequestedDayKey,
  onChangeConfig,
  onStart,
  onEnterFocusView,
  onTogglePause,
  onFinishFocus,
  onCancelFocus,
  onUpsertTodo,
  onDeleteTodo,
  onOpenSessionRecap,
  onOpenSync,
  onOpenPostureCalib,
  onOpenSettings,
  onPreviewRecap,
  onToast,
}: {
  days: DayRecord[];
  todos: TodoItem[];
  config: FocusConfig;
  production: boolean;
  desktopState?: DesktopState | null;
  webFocusing?: boolean;
  syncConfig?: SyncConfigPublic | null;
  requestedDayKey?: string | null;
  timerDisplayMode?: TimerDisplayMode;
  lowPower?: boolean;
  postureRevision?: number;
  kpmGameEnabled?: boolean;
  kpmGameSkin?: KpmGameSkin;
  availableUpdate?: AppUpdateInfo | null;
  onSelectKpmSkin?: (skin: KpmGameSkin) => void;
  onCycleTimerMode?: () => void;
  onClearRequestedDayKey?: () => void;
  onChangeConfig: (patch: Partial<FocusConfig>) => void;
  onStart: () => void;
  onEnterFocusView?: () => void;
  onTogglePause?: () => void;
  onFinishFocus?: () => void;
  onCancelFocus?: () => void;
  onUpsertTodo: (todo: TodoItem) => Promise<void> | void;
  onDeleteTodo: (id: string) => Promise<void> | void;
  onOpenSessionRecap: (session: Session) => void;
  onOpenSync: () => void;
  onOpenPostureCalib?: () => void;
  onOpenSettings: () => void;
  onPreviewRecap: () => void;
  onToast: (message: string) => void;
}) {
  const [panelTab, setPanelTab] = useState<
    "study" | "todo" | "companion" | "input"
  >("study");
  const [selectedDay, setSelectedDay] = useState<DayRecord | null>(null);
  const [timelapseSession, setTimelapseSession] = useState<Session | null>(null);
  const [tlInterval, setTlInterval] = useState<number>(30);
  const [postureStatus, setPostureStatus] = useState<PostureRuntimeStatus | null>(
    null,
  );
  const postureReady = Boolean(
    postureStatus?.hasBaseline &&
      postureStatus?.modelReady &&
      postureStatus?.runtimeReady,
  );
  const postureChipLabel = !postureStatus
    ? "待准备模型"
    : !postureStatus.runtimeReady || !postureStatus.modelReady
      ? "待准备模型"
      : !postureStatus.cameraDevice
        ? "未检测到摄像头"
        : !postureStatus.hasBaseline
          ? "待坐直定标"
          : "已定标 · 重校";

  const today = days[days.length - 1];
  const totals = totalsForDay(today);
  const week = weekTotals(days);
  const streak = streakDays(days);
  const duration = compactDuration(totals.minutes);
  const now = new Date();
  const activeSceneId =
    desktopState?.mode === "focusing" ? desktopState.scene : config.scene;
  const scene = sceneById(activeSceneId);
  const emptyYear = days.every((day) => day.minutes === 0);

  useEffect(() => {
    window.luminaDesktop
      ?.getTimelapseConfig?.()
      .then((cfg) => {
        if (cfg?.intervalSec) setTlInterval(cfg.intervalSec);
      })
      .catch(() => undefined);
    window.luminaDesktop
      ?.getPostureStatus?.()
      .then((st) => {
        setPostureStatus(st ?? null);
      })
      .catch(() => undefined);
  }, [postureRevision]);

  useEffect(() => {
    if (!requestedDayKey) return;
    const target = days.find((d) => d.key === requestedDayKey);
    if (target) {
      setSelectedDay(target);
    }
    onClearRequestedDayKey?.();
  }, [days, onClearRequestedDayKey, requestedDayKey]);

  // Keep selectedDay synced if sessions or todos update while modal is open
  const resolvedSelectedDay = useMemo(() => {
    if (!selectedDay) return null;
    return days.find((d) => d.key === selectedDay.key) ?? selectedDay;
  }, [days, selectedDay]);

  const selectedCellKey = resolvedSelectedDay?.key;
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

  const openTodoCount = useMemo(
    () =>
      todos.filter((t) => !t.deleted && !t.done && t.dateKey === today.key).length,
    [today.key, todos],
  );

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

  const cycleTimelapseInterval = () => {
    const order = [15, 30, 60];
    const nextSec = order[(order.indexOf(tlInterval) + 1) % order.length];
    setTlInterval(nextSec);
    const api = window.luminaDesktop;
    if (api?.getTimelapseConfig && api?.setTimelapseConfig) {
      void api.getTimelapseConfig().then((cur) => {
        void api.setTimelapseConfig?.({
          ...cur,
          enabled: true,
          intervalSec: nextSec,
        });
      });
    }
    onChangeConfig({ timelapse: true });
    onToast(`延时摄影采样间隔已设为 ${nextSec} 秒 / 帧`);
  };

  const isFocusing = desktopState?.mode === "focusing" || webFocusing;
  const liveRemainingSec =
    desktopState?.mode === "focusing"
      ? desktopState.countUp
        ? desktopState.elapsedSec
        : Math.max(0, desktopState.plannedSec - desktopState.elapsedSec)
      : config.durationMin * 60;
  const focusProgress =
    desktopState?.mode === "focusing"
      ? desktopState.countUp
        ? (desktopState.elapsedSec % 900) / 900
        : Math.min(1, desktopState.elapsedSec / Math.max(1, desktopState.plannedSec))
      : 0.35;
  const focusClock =
    desktopState?.mode === "focusing"
      ? timerDisplayMode === "fuzzy"
        ? formatFuzzyClock(
            liveRemainingSec,
            desktopState.elapsedSec,
            desktopState.plannedSec,
            desktopState.countUp,
          )
        : formatClock(liveRemainingSec)
      : formatClock(config.durationMin * 60);
  const focusEta =
    desktopState?.mode === "focusing"
      ? formatEstimatedEndTime(liveRemainingSec, {
          paused: desktopState.paused,
          countUp: desktopState.countUp,
          prefix: "预计",
        })
      : formatEstimatedEndTime(config.durationMin * 60, {
          paused: false,
          countUp: config.countUp,
          prefix: "若现在开始",
        });
  const focusFlowState = resolveTimerFlowState({
    active: desktopState?.mode === "focusing",
    paused: desktopState?.paused,
    countUp: desktopState?.countUp,
    remainingSec: liveRemainingSec,
    kpm: desktopState?.kpm,
  });

  const syncConnected = Boolean(
    syncConfig &&
      (syncConfig.mode === "dropbox_folder" ||
        syncConfig.hasRefreshToken ||
        syncConfig.hasAccessToken),
  );

  const folderNeedsSetup = syncConfig?.mode === "dropbox_folder"
    && syncConfig.folderV2SeedPresent === false;
  const syncNeedsAttention = Boolean(syncConfig?.targetIssue || syncConfig?.lastSyncStatus?.startsWith("同步失败"));
  const syncReady = syncConfig?.enabled && syncConnected && !folderNeedsSetup && !syncNeedsAttention;
  const syncLabel = folderNeedsSetup ? "目录待升级" : syncNeedsAttention ? "同步待检查"
    : syncReady ? "Dropbox 已连" : "数据同步";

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
          {isFocusing && onEnterFocusView && (
            <button
              type="button"
              className="top-live-pill"
              onClick={onEnterFocusView}
              title="切换到沉浸专注页"
            >
              <i className="rec-dot" />
              {desktopState?.paused ? "专注已暂停" : "专注进行中"} · {focusClock}
              <Icon name="arrow-right" size={12} />
            </button>
          )}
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
          {availableUpdate?.hasUpdate && availableUpdate.latestVersion && (
            <button
              type="button"
              className="update-pill-btn"
              onClick={onOpenSettings}
              title={`点击打开设置升级至 v${availableUpdate.latestVersion}`}
            >
              <Icon name="download" size={13} />
              <span>发现 v{availableUpdate.latestVersion}</span>
            </button>
          )}
          <button
            type="button"
            className={`sync-pill-btn ${syncReady ? "is-synced" : ""}`}
            onClick={onOpenSync}
            title={folderNeedsSetup ? "请在 Dropbox 设置中确认 V2 迁移，或等待其他设备的迁移起点同步完成"
              : syncNeedsAttention ? syncConfig?.targetIssue || syncConfig?.lastSyncStatus || "检查同步设置"
              : "Dropbox 学习数据同步（不含视频数据）"}
          >
            <Icon name="cloud" size={14} />
            <span>{syncLabel}</span>
          </button>
          <button
            className="icon-btn icon-btn--badge"
            onClick={onOpenSettings}
            aria-label="打开外观与隐私设置"
            title={
              availableUpdate?.hasUpdate && availableUpdate.latestVersion
                ? `外观与隐私设置（可升级至 v${availableUpdate.latestVersion}）`
                : "外观与隐私设置"
            }
          >
            <Icon name="settings" size={17} />
            {availableUpdate?.hasUpdate && <i className="icon-btn__dot" aria-hidden="true" />}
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
              {emptyYear && !isFocusing ? (
                <>还没有第一段记录。选一个场景，从 25 分钟开始。</>
              ) : (
                <>
                  今天有 <b>{formatMinutes(totals.minutes)}</b> 交给了真正重要的事
                  {openTodoCount > 0 ? ` · 还有 ${openTodoCount} 项待办待推进` : ""}。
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
                {(
                  totals.netInput +
                  (desktopState?.mode === "focusing" ? desktopState.netInput : 0)
                ).toLocaleString("zh-CN")}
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
                  {desktopState?.mode === "focusing" ? "实时 KPM" : "平均 KPM"}
                </div>
                <div className="stat__value">
                  {(desktopState?.mode === "focusing"
                    ? desktopState.kpm
                    : totals.kpm) || 0}
                  <em>键/分</em>
                </div>
                <div className="stat__foot">
                  CPM{" "}
                  {(desktopState?.mode === "focusing"
                    ? desktopState.cpm
                    : totals.cpm) || 0}
                  {totals.posture > 0 ? ` · 坐姿 ${totals.posture}%` : ""}
                </div>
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
                  {panelTab === "study"
                    ? "专注日历"
                    : panelTab === "todo"
                      ? "待办与时间轴日程"
                      : panelTab === "companion"
                        ? "心流游伴 · 世界图鉴"
                        : "输入热力"}
                  <span className="panel-head__meta">
                    {panelTab === "study"
                      ? "近 32 周 · 点击任意格子回顾当日数据"
                      : panelTab === "todo"
                        ? "划拉时间轴自动新建日程"
                        : panelTab === "companion"
                          ? "随敲击频率进化 · 支持星穹 / 苔藓 / 深海三套世界"
                          : "键盘与节律"}
                  </span>
                </h2>
                <p>
                  {panelTab === "study"
                    ? bestHour
                      ? `最专注的时段在 ${bestHour} 附近 · 点击热力格可打开数据回顾`
                      : "点击任意日期格可回顾当日专注轨迹、频率曲线与待办完成情况"
                    : panelTab === "todo"
                      ? "左侧管理今日待办，右侧在时间轴按住上下划拉即可框选时段排程"
                      : panelTab === "companion"
                        ? "点击画布驿站或下方数字节点可查看 6 阶进化图鉴，闲暇时也能直接试打测试"
                        : "键位频次仅计数，不记录任何字符"}
                </p>
              </div>
              <div className="seg-tabs" role="tablist" aria-label="日历与待办模块切换">
                <button
                  type="button"
                  role="tab"
                  aria-selected={panelTab === "study"}
                  className={panelTab === "study" ? "is-active" : ""}
                  onClick={() => setPanelTab("study")}
                >
                  专注日历
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={panelTab === "todo"}
                  className={panelTab === "todo" ? "is-active" : ""}
                  onClick={() => setPanelTab("todo")}
                >
                  待办事项
                  {openTodoCount > 0 && (
                    <em className="seg-tabs__badge">{openTodoCount}</em>
                  )}
                </button>
                {kpmGameEnabled && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelTab === "companion"}
                    className={panelTab === "companion" ? "is-active" : ""}
                    onClick={() => setPanelTab("companion")}
                  >
                    心流游伴
                  </button>
                )}
                {!production && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelTab === "input"}
                    className={panelTab === "input" ? "is-active" : ""}
                    onClick={() => setPanelTab("input")}
                  >
                    键盘热力
                  </button>
                )}
              </div>
            </div>

            {panelTab === "study" ? (
              <StudyHeatmap
                days={days}
                selectedKey={selectedCellKey}
                onSelect={handleCell}
              />
            ) : panelTab === "todo" ? (
              <TodoSchedulePanel
                dateKey={today.key}
                dateLabel="今日"
                todos={todos}
                onUpsertTodo={onUpsertTodo}
                onDeleteTodo={onDeleteTodo}
                onFocusTodo={(todo) => {
                  const dur =
                    todo.startMin != null &&
                    todo.endMin != null &&
                    todo.endMin > todo.startMin
                      ? Math.min(120, Math.max(5, todo.endMin - todo.startMin))
                      : config.durationMin;
                  onChangeConfig({
                    scene: todo.scene || "writing",
                    durationMin: dur,
                    countUp: false,
                  });
                  onToast(
                    `已载入「${todo.title}」(${dur} 分钟 · ${
                      sceneById(todo.scene || "writing").name
                    })`,
                  );
                }}
              />
            ) : panelTab === "companion" ? (
              <CompanionArcade
                days={days}
                liveState={desktopState}
                scene={activeSceneId}
                skin={kpmGameSkin}
                lowPower={lowPower}
                onSelectSkin={(skin) => onSelectKpmSkin?.(skin)}
              />
            ) : (
              <KeyboardHeatmap days={days} />
            )}
          </div>

          <TodayRhythmChart
            sessions={today.sessions}
            liveState={desktopState}
            isToday
            variant="dashboard"
            onSelectSession={(sessionId) => {
              const found = today.sessions.find((s) => s.id === sessionId);
              if (found) onOpenSessionRecap(found);
            }}
            onSelectOverview={() => setSelectedDay(today)}
          />
        </section>

        <aside className="setup">
          {isFocusing ? (
            <>
              <div className="setup-head">
                <h2>{desktopState?.paused ? "专注已暂停" : "当前正在专注"}</h2>
                <button
                  type="button"
                  className="setup-mode-chip"
                  onClick={onCycleTimerMode}
                  title="切换计时表盘视觉（精确读秒 / 柔和模糊 / 微光液面）"
                >
                  {TIMER_MODE_LABELS[timerDisplayMode]}
                </button>
              </div>

              <div className="setup-timer">
                <TimerRing
                  progress={focusProgress}
                  size={116}
                  stroke={3.2}
                  visualMode={timerDisplayMode}
                  phases={!desktopState?.countUp}
                  milestones={
                    desktopState?.countUp
                      ? countUpMilestones(desktopState.elapsedSec)
                      : 0
                  }
                  flowState={focusFlowState}
                  lowPower={lowPower}
                >
                  <span
                    className={`setup-time ${
                      timerDisplayMode === "fuzzy" ? "is-fuzzy" : ""
                    }`}
                  >
                    {focusClock}
                  </span>
                  <span className="setup-time__label">
                    {desktopState?.paused
                      ? "已暂停"
                      : focusEta ?? (desktopState?.countUp ? "正计时" : "本轮剩余")}
                  </span>
                </TimerRing>
              </div>

              <div className="live-focus-stats">
                <div>
                  <span>当前场景</span>
                  <b>{scene.name}</b>
                </div>
                <div>
                  <span>实时 KPM</span>
                  <b>{desktopState?.kpm ?? 0}</b>
                </div>
                <div>
                  <span>本轮净输入</span>
                  <b>{(desktopState?.netInput ?? 0).toLocaleString("zh-CN")} 字</b>
                </div>
                {kpmGameEnabled && (
                  <div>
                    <span>伴学航程</span>
                    <b>
                      {(desktopState?.orbitDistance ?? 0).toFixed(1)}{" "}
                      {skinUnitLabel(kpmGameSkin)}
                    </b>
                  </div>
                )}
                <div>
                  <span>延时摄影</span>
                  <b>
                    {desktopState?.timelapseEnabled ?? config.timelapse
                      ? `${desktopState?.timelapseFrames ?? 0} 帧 (${
                          desktopState?.timelapseInterval ?? tlInterval
                        }s)`
                      : "未开启"}
                  </b>
                </div>
                {desktopState?.postureEnabled && (
                  <div>
                    <span>坐姿守护</span>
                    <b>
                      {desktopState.postureAlert
                        ? desktopState.postureReason || "需要调整"
                        : desktopState.postureStatus === "ok"
                          ? `良好 (${desktopState.postureScore ?? 100}%)`
                          : desktopState.postureStatus === "missing_model"
                            ? "未下载模型"
                            : desktopState.postureStatus === "uncalibrated"
                              ? "待坐直定标"
                              : desktopState.postureStatus === "no_camera"
                                ? "摄像头异常"
                                : desktopState.postureStatus === "paused"
                                  ? "已暂停"
                                  : desktopState.postureStatus === "away"
                                    ? "离座待机"
                                    : "监测中"}
                    </b>
                  </div>
                )}
              </div>

              <div className="live-focus-actions">
                {onEnterFocusView && (
                  <button
                    type="button"
                    className="start-btn"
                    onClick={onEnterFocusView}
                  >
                    <span>进入沉浸专注页</span>
                    <span className="start-btn__icon">
                      <Icon name="arrow-right" size={18} />
                    </span>
                  </button>
                )}
                <div className="live-focus-subactions">
                  {onTogglePause && (
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={onTogglePause}
                      disabled={desktopState?.finishSaveFailed}
                    >
                      <Icon
                        name={desktopState?.paused ? "play" : "pause"}
                        size={14}
                      />
                      {desktopState?.paused ? "继续专注" : "暂停"}
                    </button>
                  )}
                  {onFinishFocus && (
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={onFinishFocus}
                    >
                      <Icon name="stop" size={13} />
                      {desktopState?.finishSaveFailed ? "重试保存" : "结束并复盘"}
                    </button>
                  )}
                  {onCancelFocus && (
                    <button
                      type="button"
                      className="ghost-btn ghost-btn--danger"
                      onClick={onCancelFocus}
                      title="放弃本轮，不计入历史"
                    >
                      放弃
                    </button>
                  )}
                </div>
              </div>
              <p className="start-hint" role={desktopState?.finishSaveFailed ? "status" : undefined}>
                {desktopState?.finishSaveFailed
                  ? "专注未保存。请检查本地磁盘后重试。"
                  : "你可以在专注期间随时浏览热力图、今日频率图与待办日程"}
              </p>
            </>
          ) : (
            <>
              <div className="setup-head">
                <h2>开始专注</h2>
                <button
                  type="button"
                  className="setup-mode-chip"
                  onClick={onCycleTimerMode}
                  title="切换计时表盘视觉（精确读秒 / 柔和模糊 / 微光液面）"
                >
                  {TIMER_MODE_LABELS[timerDisplayMode]}
                </button>
              </div>

              <div className="setup-timer">
                <TimerRing
                  progress={config.countUp ? 0.32 : 0.015}
                  size={112}
                  stroke={3}
                  visualMode={timerDisplayMode}
                  phases={!config.countUp}
                  lowPower={lowPower}
                >
                  <span className="setup-time">
                    {config.countUp
                      ? "00:00"
                      : formatClock(config.durationMin * 60)}
                  </span>
                  <span className="setup-time__label">
                    {config.countUp
                      ? "正计时"
                      : focusEta ?? "专注时长"}
                  </span>
                </TimerRing>
              </div>

              <div className="preset-row" role="group" aria-label="专注时长预设">
                {presets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={
                      !config.countUp && config.durationMin === preset
                        ? "is-active"
                        : ""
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
                    className={`scene-card ${
                      config.scene === item.id ? "is-active" : ""
                    }`}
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

              <div className="toggle-stack">
                <div className="toggle-row">
                  <span className="toggle-row__icon">
                    <Icon name="camera" size={15} />
                  </span>
                  <div className="toggle-row__copy">
                    <b>桌面延时摄影</b>
                    <span>
                      <button
                        type="button"
                        className="lapse-interval-chip"
                        onClick={cycleTimelapseInterval}
                        title="点击切换采样间隔 (15s / 30s / 60s)"
                      >
                        {tlInterval} 秒 / 帧
                      </button>{" "}
                      · 本地合成 MP4
                    </span>
                  </div>
                  <Toggle
                    checked={config.timelapse}
                    onChange={(timelapse) => {
                      onChangeConfig({ timelapse });
                      const api = window.luminaDesktop;
                      if (api?.getTimelapseConfig && api?.setTimelapseConfig) {
                        void api.getTimelapseConfig().then((cur) => {
                          void api.setTimelapseConfig?.({
                            ...cur,
                            enabled: timelapse,
                          });
                        });
                      }
                    }}
                    label="桌面延时摄影"
                  />
                </div>
                <div className="toggle-row">
                  <span className="toggle-row__icon">
                    <Icon name="posture" size={15} />
                  </span>
                  <div className="toggle-row__copy">
                    <b>实时坐姿监测</b>
                    <span>
                      {onOpenPostureCalib ? (
                        <button
                          type="button"
                          className="lapse-interval-chip"
                          onClick={onOpenPostureCalib}
                          title="校准标准坐姿与准备本地 ONNX 模型"
                        >
                          {postureChipLabel}
                        </button>
                      ) : (
                        "端侧推理"
                      )}{" "}
                      · 画面不落盘
                    </span>
                  </div>
                  <Toggle
                    checked={config.posture}
                    onChange={(posture) => {
                      onChangeConfig({ posture });
                      if (posture && production && !postureReady && onOpenPostureCalib) {
                        onOpenPostureCalib();
                      }
                    }}
                    label="实时坐姿监测"
                  />
                </div>
              </div>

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
                鼠标穿透 · 专注时可随时打开主界面
              </p>
            </>
          )}
        </aside>
      </div>

      <footer className="widget-foot">
        <span className="privacy-note">
          <i className="privacy-dot" />
          {production
            ? "数据存本机 SQLite · Dropbox 可选同步纯统计与待办（不含视频）"
            : "数据仅存本机 · 无明文字符 · 支持 Dropbox 脱敏数据同步"}
        </span>
        {!production && (
          <button type="button" onClick={onPreviewRecap}>
            <Icon name="sparkles" size={13} />
            查看 AI 复盘示例
            <Icon name="chevron-right" size={13} />
          </button>
        )}
      </footer>

      {resolvedSelectedDay && (
        <DayDetail
          day={resolvedSelectedDay}
          days={days}
          todos={todos}
          production={production}
          onSelectDay={(next) => setSelectedDay(next)}
          onOpenSessionRecap={(session) => {
            setSelectedDay(null);
            onOpenSessionRecap(session);
          }}
          onPlayTimelapse={(session) => setTimelapseSession(session)}
          onClose={() => setSelectedDay(null)}
        />
      )}

      {timelapseSession && (
        <TimelapseModal
          sessionId={timelapseSession.id}
          title={`${timelapseSession.dateKey} ${timelapseSession.start} · ${
            sceneById(timelapseSession.scene).name
          } 延时回放`}
          fallbackFrames={
            timelapseSession.timelapseFrames ||
            Math.max(1, Math.round((timelapseSession.minutes * 60) / 30))
          }
          fallbackInterval={timelapseSession.timelapseInterval ?? 30}
          isSample={!production}
          onClose={() => setTimelapseSession(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
