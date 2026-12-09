import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { SceneId, TodoItem } from "../types";
import { formatMinuteOfDay, SCENES, sceneById } from "../lib/data";
import { Icon } from "./icons";

const TIMELINE_START_MIN = 360; // 06:00
const TIMELINE_END_MIN = 1440; // 24:00
const TIMELINE_SPAN_MIN = TIMELINE_END_MIN - TIMELINE_START_MIN; // 1080 min (18h)
const HOUR_HEIGHT_PX = 34; // 18 * 34 = 612px scrollable track
const TRACK_HEIGHT_PX = (TIMELINE_SPAN_MIN / 60) * HOUR_HEIGHT_PX;
const SNAP_MIN = 15;

function snapMinute(min: number): number {
  const clamped = Math.max(TIMELINE_START_MIN, Math.min(TIMELINE_END_MIN, min));
  return Math.round(clamped / SNAP_MIN) * SNAP_MIN;
}

function minuteToTimeInput(min: number): string {
  const safe = Math.max(0, Math.min(1439, min));
  const hh = Math.floor(safe / 60);
  const mm = safe % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function timeInputToMinute(val: string, fallback: number): number {
  const [hRaw, mRaw] = (val || "").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return Math.max(0, Math.min(1440, h * 60 + m));
}

interface DraftModalState {
  editingId: string | null;
  title: string;
  note: string;
  scene: SceneId;
  startMin: number;
  endMin: number;
  bindTodoId: string;
}

export function TodoSchedulePanel({
  dateKey,
  dateLabel,
  todos,
  onUpsertTodo,
  onDeleteTodo,
  onFocusTodo,
}: {
  dateKey: string;
  dateLabel: string;
  todos: TodoItem[];
  onUpsertTodo: (todo: TodoItem) => Promise<void> | void;
  onDeleteTodo: (id: string) => Promise<void> | void;
  onFocusTodo?: (todo: TodoItem) => void;
}) {
  const [quickTitle, setQuickTitle] = useState("");
  const [quickScene, setQuickScene] = useState<SceneId>("writing");
  const [filter, setFilter] = useState<"all" | "open" | "scheduled">("all");

  const [dragRange, setDragRange] = useState<{
    anchorMin: number;
    currentMin: number;
  } | null>(null);

  const [modalDraft, setModalDraft] = useState<DraftModalState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const dayTodos = useMemo(
    () =>
      todos
        .filter((t) => !t.deleted && t.dateKey === dateKey)
        .sort((a, b) => {
          if (a.done !== b.done) return a.done ? 1 : -1;
          const aStart = a.startMin ?? 9999;
          const bStart = b.startMin ?? 9999;
          if (aStart !== bStart) return aStart - bStart;
          return a.createdAt - b.createdAt;
        }),
    [dateKey, todos],
  );

  const filteredTodos = useMemo(() => {
    if (filter === "open") return dayTodos.filter((t) => !t.done);
    if (filter === "scheduled")
      return dayTodos.filter((t) => t.startMin != null && t.endMin != null);
    return dayTodos;
  }, [dayTodos, filter]);

  const scheduledTodos = useMemo(
    () =>
      dayTodos
        .filter(
          (t): t is TodoItem & { startMin: number; endMin: number } =>
            t.startMin != null && t.endMin != null && t.endMin > t.startMin,
        )
        .sort((a, b) => a.startMin - b.startMin),
    [dayTodos],
  );

  const unscheduledOpenTodos = useMemo(
    () => dayTodos.filter((t) => !t.done && (t.startMin == null || t.endMin == null)),
    [dayTodos],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const now = new Date();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const targetMin =
      curMin >= TIMELINE_START_MIN && curMin <= TIMELINE_END_MIN ? curMin - 90 : 510;
    const offsetPx =
      ((Math.max(TIMELINE_START_MIN, targetMin) - TIMELINE_START_MIN) /
        TIMELINE_SPAN_MIN) *
      TRACK_HEIGHT_PX;
    el.scrollTop = Math.max(0, offsetPx);
  }, []);

  useEffect(() => {
    if (modalDraft) {
      window.setTimeout(() => titleInputRef.current?.focus(), 30);
    }
  }, [modalDraft]);

  const handleQuickAdd = () => {
    const title = quickTitle.trim();
    if (!title) return;
    const now = Date.now();
    const next: TodoItem = {
      id: `todo-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      note: "",
      dateKey,
      startMin: null,
      endMin: null,
      scene: quickScene,
      done: false,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    setQuickTitle("");
    void onUpsertTodo(next);
  };

  const toggleDone = (item: TodoItem) => {
    const nextDone = !item.done;
    const now = Date.now();
    void onUpsertTodo({
      ...item,
      done: nextDone,
      completedAt: nextDone ? now : null,
      updatedAt: now,
    });
  };

  const clientYToMinute = (clientY: number): number => {
    const track = trackRef.current;
    if (!track) return 540;
    const rect = track.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const rawMin = TIMELINE_START_MIN + (relY / rect.height) * TIMELINE_SPAN_MIN;
    return snapMinute(rawMin);
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-schedule-item]")) return;
    event.preventDefault();
    const startMin = clientYToMinute(event.clientY);
    setDragRange({
      anchorMin: startMin,
      currentMin: Math.min(TIMELINE_END_MIN, startMin + 30),
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRange) return;
    const cur = clientYToMinute(event.clientY);
    setDragRange((prev) => (prev ? { ...prev, currentMin: cur } : null));
  };

  const finishTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRange) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const rawStart = Math.min(dragRange.anchorMin, dragRange.currentMin);
    const rawEnd = Math.max(dragRange.anchorMin, dragRange.currentMin);
    const startMin = Math.min(TIMELINE_END_MIN - 15, rawStart);
    const endMin = Math.min(
      TIMELINE_END_MIN,
      Math.max(startMin + 30, rawEnd === rawStart ? startMin + 45 : rawEnd),
    );
    setDragRange(null);
    setModalDraft({
      editingId: null,
      title: "",
      note: "",
      scene: quickScene,
      startMin,
      endMin,
      bindTodoId: "",
    });
  };

  const openEditScheduleModal = (item: TodoItem) => {
    const startMin = item.startMin ?? 540;
    const endMin = item.endMin ?? Math.min(1440, startMin + 45);
    setModalDraft({
      editingId: item.id,
      title: item.title,
      note: item.note || "",
      scene: item.scene || "writing",
      startMin,
      endMin,
      bindTodoId: "",
    });
  };

  const saveModalSchedule = () => {
    if (!modalDraft) return;
    const now = Date.now();
    const startMin = Math.min(modalDraft.startMin, modalDraft.endMin - 15);
    const endMin = Math.max(startMin + 15, modalDraft.endMin);

    if (modalDraft.bindTodoId) {
      const existing = dayTodos.find((t) => t.id === modalDraft.bindTodoId);
      if (existing) {
        void onUpsertTodo({
          ...existing,
          title: modalDraft.title.trim() || existing.title,
          note: modalDraft.note.trim() || existing.note,
          scene: modalDraft.scene,
          startMin,
          endMin,
          updatedAt: now,
        });
        setModalDraft(null);
        return;
      }
    }

    const title = modalDraft.title.trim();
    if (!title) return;

    if (modalDraft.editingId) {
      const existing = dayTodos.find((t) => t.id === modalDraft.editingId);
      if (existing) {
        void onUpsertTodo({
          ...existing,
          title,
          note: modalDraft.note.trim(),
          scene: modalDraft.scene,
          startMin,
          endMin,
          updatedAt: now,
        });
        setModalDraft(null);
        return;
      }
    }

    const created: TodoItem = {
      id: `todo-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      note: modalDraft.note.trim(),
      dateKey,
      startMin,
      endMin,
      scene: modalDraft.scene,
      done: false,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    void onUpsertTodo(created);
    setModalDraft(null);
  };

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowTopPct =
    nowMin >= TIMELINE_START_MIN && nowMin <= TIMELINE_END_MIN
      ? ((nowMin - TIMELINE_START_MIN) / TIMELINE_SPAN_MIN) * 100
      : null;

  const dragPreview = useMemo(() => {
    if (!dragRange) return null;
    const s = Math.min(dragRange.anchorMin, dragRange.currentMin);
    const e = Math.max(s + 15, Math.max(dragRange.anchorMin, dragRange.currentMin));
    const topPct = ((s - TIMELINE_START_MIN) / TIMELINE_SPAN_MIN) * 100;
    const heightPct = ((e - s) / TIMELINE_SPAN_MIN) * 100;
    return { startMin: s, endMin: e, topPct, heightPct };
  }, [dragRange]);

  const hours = useMemo(
    () => Array.from({ length: 19 }, (_, idx) => 6 + idx),
    [],
  );

  const doneCount = dayTodos.filter((t) => t.done).length;

  return (
    <div className="todo-schedule">
      <div className="todo-col">
        <div className="todo-quick-bar">
          <input
            type="text"
            className="todo-quick-input"
            placeholder={`添加${dateLabel}待办，回车创建…`}
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleQuickAdd();
              }
            }}
          />
          <button
            type="button"
            className="todo-scene-cycle"
            title="切换默认学习场景"
            onClick={() => {
              const idx = SCENES.findIndex((s) => s.id === quickScene);
              setQuickScene(SCENES[(idx + 1) % SCENES.length].id);
            }}
          >
            {sceneById(quickScene).name.slice(0, 2)}
          </button>
          <button
            type="button"
            className="todo-add-btn"
            onClick={handleQuickAdd}
            aria-label="添加待办"
          >
            <Icon name="plus" size={13} />
          </button>
        </div>

        <div className="todo-filter-bar">
          <div className="todo-filters" role="group" aria-label="待办筛选">
            <button
              type="button"
              className={filter === "all" ? "is-active" : ""}
              onClick={() => setFilter("all")}
            >
              全部 ({dayTodos.length})
            </button>
            <button
              type="button"
              className={filter === "open" ? "is-active" : ""}
              onClick={() => setFilter("open")}
            >
              待完成 ({dayTodos.length - doneCount})
            </button>
            <button
              type="button"
              className={filter === "scheduled" ? "is-active" : ""}
              onClick={() => setFilter("scheduled")}
            >
              已排程 ({scheduledTodos.length})
            </button>
          </div>
        </div>

        <div className="todo-list">
          {filteredTodos.length === 0 ? (
            <div className="todo-empty">
              <Icon name="list" size={16} />
              <span>暂无待办 · 可左侧回车添加或在右侧划拉时间轴排程</span>
            </div>
          ) : (
            filteredTodos.map((item) => {
              const sc = sceneById(item.scene || "writing");
              const hasSlot = item.startMin != null && item.endMin != null;
              return (
                <div
                  key={item.id}
                  className={`todo-item ${item.done ? "is-done" : ""}`}
                >
                  <button
                    type="button"
                    className={`todo-check ${item.done ? "is-checked" : ""}`}
                    onClick={() => toggleDone(item)}
                    aria-label={item.done ? "标记为未完成" : "标记为已完成"}
                  >
                    {item.done && <Icon name="check" size={11} />}
                  </button>
                  <div
                    className="todo-item__body"
                    onClick={() => openEditScheduleModal(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") openEditScheduleModal(item);
                    }}
                  >
                    <span className="todo-item__title">{item.title}</span>
                    <span className="todo-item__sub">
                      {hasSlot ? (
                        <em className="todo-slot-chip">
                          {formatMinuteOfDay(item.startMin!)}–
                          {formatMinuteOfDay(item.endMin!)}
                        </em>
                      ) : (
                        <em className="todo-slot-chip is-muted">点击排程</em>
                      )}
                      <span>{sc.name}</span>
                    </span>
                  </div>
                  <div className="todo-item__actions">
                    {!item.done && onFocusTodo && (
                      <button
                        type="button"
                        className="todo-act-btn"
                        title="以此待办配置专注时长与场景"
                        onClick={() => onFocusTodo(item)}
                      >
                        <Icon name="play" size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="todo-act-btn todo-act-btn--del"
                      title="删除待办"
                      onClick={() => void onDeleteTodo(item.id)}
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="timeline-col">
        <div className="timeline-col__head">
          <span>
            <Icon name="clock" size={12} />
            时间轴日程
          </span>
          <small>按住上下划拉自动唤起日程添加</small>
        </div>

        <div ref={scrollRef} className="timeline-scroll">
          <div
            ref={trackRef}
            className={`timeline-track ${dragRange ? "is-dragging" : ""}`}
            style={{ height: `${TRACK_HEIGHT_PX}px` }}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={finishTrackDrag}
            onPointerCancel={() => setDragRange(null)}
          >
            {hours.map((hour) => {
              const topPct = (((hour * 60 - TIMELINE_START_MIN) / TIMELINE_SPAN_MIN) * 100);
              return (
                <div
                  key={hour}
                  className="timeline-hour-line"
                  style={{ top: `${topPct}%` }}
                >
                  <span>{`${String(hour).padStart(2, "0")}:00`}</span>
                  <i />
                </div>
              );
            })}

            {nowTopPct !== null && (
              <div className="timeline-now-line" style={{ top: `${nowTopPct}%` }}>
                <em />
                <i />
              </div>
            )}

            {scheduledTodos.map((item) => {
              const s = Math.max(TIMELINE_START_MIN, item.startMin);
              const e = Math.min(TIMELINE_END_MIN, Math.max(s + 15, item.endMin));
              const topPct = ((s - TIMELINE_START_MIN) / TIMELINE_SPAN_MIN) * 100;
              const heightPct = Math.max(
                2.4,
                ((e - s) / TIMELINE_SPAN_MIN) * 100,
              );
              return (
                <button
                  key={item.id}
                  type="button"
                  data-schedule-item
                  className={`timeline-block timeline-block--${item.scene} ${
                    item.done ? "is-done" : ""
                  }`}
                  style={{
                    top: `${topPct}%`,
                    height: `${heightPct}%`,
                  }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    openEditScheduleModal(item);
                  }}
                  title={`${formatMinuteOfDay(item.startMin)}–${formatMinuteOfDay(
                    item.endMin,
                  )} · ${item.title}`}
                >
                  <span className="timeline-block__time">
                    {formatMinuteOfDay(item.startMin)}–{formatMinuteOfDay(item.endMin)}
                  </span>
                  <b className="timeline-block__title">{item.title}</b>
                </button>
              );
            })}

            {dragPreview && (
              <div
                className="timeline-drag-selection"
                style={{
                  top: `${dragPreview.topPct}%`,
                  height: `${Math.max(2.4, dragPreview.heightPct)}%`,
                }}
              >
                <span>
                  {formatMinuteOfDay(dragPreview.startMin)} –{" "}
                  {formatMinuteOfDay(dragPreview.endMin)} ·{" "}
                  {dragPreview.endMin - dragPreview.startMin} 分钟
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {modalDraft && (
        <div
          className="overlay-scrim overlay-scrim--top"
          onMouseDown={() => setModalDraft(null)}
        >
          <div
            className="schedule-modal glass-strong"
            role="dialog"
            aria-modal="true"
            aria-label={modalDraft.editingId ? "编辑时间轴日程" : "新建时间轴日程"}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <header className="schedule-modal__head">
              <div>
                <span className="eyebrow">TIMELINE SCHEDULE</span>
                <h3>
                  {modalDraft.editingId ? "编辑日程时段" : "添加时间轴日程"}
                  <span>
                    {formatMinuteOfDay(modalDraft.startMin)} –{" "}
                    {formatMinuteOfDay(modalDraft.endMin)}（
                    {Math.max(15, modalDraft.endMin - modalDraft.startMin)} 分钟）
                  </span>
                </h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setModalDraft(null)}
                aria-label="关闭日程窗口"
              >
                <Icon name="close" size={15} />
              </button>
            </header>

            <div className="schedule-modal__body">
              {!modalDraft.editingId && unscheduledOpenTodos.length > 0 && (
                <label className="schedule-field">
                  <span>关联已有待办（可选）</span>
                  <select
                    className="sync-input"
                    value={modalDraft.bindTodoId}
                    onChange={(e) => {
                      const pickedId = e.target.value;
                      const picked = unscheduledOpenTodos.find((t) => t.id === pickedId);
                      setModalDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              bindTodoId: pickedId,
                              title: picked ? picked.title : prev.title,
                              scene: picked ? picked.scene : prev.scene,
                            }
                          : null,
                      );
                    }}
                  >
                    <option value="">— 直接新建一条日程任务 —</option>
                    {unscheduledOpenTodos.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="schedule-field">
                <span>日程标题</span>
                <input
                  ref={titleInputRef}
                  type="text"
                  className="sync-input"
                  placeholder="例如：精读 Transformer 论文第 3 节 / 完成算法题"
                  value={modalDraft.title}
                  onChange={(e) =>
                    setModalDraft((prev) =>
                      prev ? { ...prev, title: e.target.value } : null,
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveModalSchedule();
                    }
                  }}
                />
              </label>

              <div className="schedule-time-row">
                <label className="schedule-field">
                  <span>开始时间</span>
                  <input
                    type="time"
                    step={900}
                    className="sync-input"
                    value={minuteToTimeInput(modalDraft.startMin)}
                    onChange={(e) => {
                      const nextStart = timeInputToMinute(
                        e.target.value,
                        modalDraft.startMin,
                      );
                      setModalDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              startMin: nextStart,
                              endMin: Math.max(nextStart + 15, prev.endMin),
                            }
                          : null,
                      );
                    }}
                  />
                </label>
                <label className="schedule-field">
                  <span>结束时间</span>
                  <input
                    type="time"
                    step={900}
                    className="sync-input"
                    value={minuteToTimeInput(
                      modalDraft.endMin >= 1440 ? 1439 : modalDraft.endMin,
                    )}
                    onChange={(e) => {
                      const nextEnd = timeInputToMinute(
                        e.target.value,
                        modalDraft.endMin,
                      );
                      setModalDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              endMin: Math.max(prev.startMin + 15, nextEnd),
                            }
                          : null,
                      );
                    }}
                  />
                </label>
              </div>

              <div className="schedule-field">
                <span>学习场景</span>
                <div className="schedule-scenes">
                  {SCENES.map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      className={modalDraft.scene === sc.id ? "is-active" : ""}
                      onClick={() =>
                        setModalDraft((prev) =>
                          prev ? { ...prev, scene: sc.id } : null,
                        )
                      }
                    >
                      {sc.name}
                    </button>
                  ))}
                </div>
              </div>

              <label className="schedule-field">
                <span>备注（可选）</span>
                <input
                  type="text"
                  className="sync-input"
                  placeholder="补充目标页码或验收标准…"
                  value={modalDraft.note}
                  onChange={(e) =>
                    setModalDraft((prev) =>
                      prev ? { ...prev, note: e.target.value } : null,
                    )
                  }
                />
              </label>
            </div>

            <footer className="schedule-modal__foot">
              {modalDraft.editingId ? (
                <button
                  type="button"
                  className="ghost-btn ghost-btn--danger"
                  onClick={() => {
                    void onDeleteTodo(modalDraft.editingId!);
                    setModalDraft(null);
                  }}
                >
                  <Icon name="trash" size={13} />
                  删除日程
                </button>
              ) : (
                <span />
              )}
              <div className="schedule-modal__actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setModalDraft(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={!modalDraft.title.trim() && !modalDraft.bindTodoId}
                  onClick={saveModalSchedule}
                >
                  <Icon name="check" size={14} />
                  保存日程
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
