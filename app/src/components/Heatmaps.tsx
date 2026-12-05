import { useMemo, useState } from "react";
import type { DayRecord } from "../types";
import {
  buildHeatmap,
  buildHourDensity,
  KEYBOARD_ROWS,
  type HeatCell,
} from "../lib/data";

const WEEKDAYS = ["一", "", "三", "", "五", "", "日"];

export function StudyHeatmap({
  days,
  selectedKey,
  onSelect,
}: {
  days: DayRecord[];
  selectedKey?: string;
  onSelect: (cell: HeatCell) => void;
}) {
  const { columns, monthLabels } = useMemo(() => buildHeatmap(days), [days]);
  return (
    <div className="study-heatmap">
      <div className="heatmap-months" aria-hidden="true">
        {monthLabels.map((month, index) => (
          <span
            key={`${month.label}-${index}`}
            style={{ gridColumn: month.column + 1 }}
          >
            {month.label}
          </span>
        ))}
      </div>
      <div className="heatmap-body">
        <div className="heatmap-weekdays" aria-hidden="true">
          {WEEKDAYS.map((day, index) => (
            <span key={index}>{day}</span>
          ))}
        </div>
        <div
          className="heatmap-grid"
          style={{
            gridTemplateColumns: `repeat(${columns.length}, 13px)`,
            gridTemplateRows: "repeat(7, 13px)",
          }}
          role="grid"
          aria-label="每日学习时长热力图"
        >
          {columns.map((week) =>
            week.cells.map((cell) => (
              <button
                key={cell.key}
                type="button"
                role="gridcell"
                title={`${cell.date.getMonth() + 1} 月 ${cell.date.getDate()} 日 · ${
                  cell.minutes > 0 ? `${cell.minutes} 分钟` : "没有记录"
                }`}
                aria-label={`${cell.key}，${cell.minutes} 分钟`}
                className={`heat-cell level-${cell.level} ${
                  cell.future ? "is-future" : ""
                } ${selectedKey === cell.key ? "is-selected" : ""}`}
                onClick={() => onSelect(cell)}
              />
            )),
          )}
        </div>
      </div>
      <div className="heatmap-footer">
        <span className="heatmap-caption">
          过去 32 周 · 点击方块查看当日切片
        </span>
        <span className="heatmap-legend" aria-hidden="true">
          少
          {[0, 1, 2, 3, 4].map((level) => (
            <i key={level} className={`heat-cell level-${level}`} />
          ))}
          多
        </span>
      </div>
    </div>
  );
}

export function KeyboardHeatmap({ days }: { days: DayRecord[] }) {
  const [mode, setMode] = useState<"keys" | "hours">("keys");
  return (
    <div className="keyboard-module">
      <div className="keyboard-toolbar">
        <span className="keyboard-caption">本周输入强度</span>
        <div className="micro-seg" role="tablist" aria-label="键盘热力图视图">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "keys"}
            className={mode === "keys" ? "is-active" : ""}
            onClick={() => setMode("keys")}
          >
            键位
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "hours"}
            className={mode === "hours" ? "is-active" : ""}
            onClick={() => setMode("hours")}
          >
            时段
          </button>
        </div>
      </div>
      {mode === "keys" ? (
        <KeyboardKeys />
      ) : (
        <HourDensity days={days} />
      )}
    </div>
  );
}

function KeyboardKeys() {
  return (
    <div className="keyboard-wrap">
      <div className="keyboard" aria-label="实体键盘键位热力图">
        {KEYBOARD_ROWS.map((row, rowIndex) => (
          <div className="keyboard-row" key={rowIndex}>
            {row.map((key, keyIndex) => {
              const hot = key.freq > 0.62;
              return (
                <span
                  key={`${key.label}-${keyIndex}`}
                  className={`keycap ${key.label === "⌫" ? "keycap--backspace" : ""}`}
                  style={{
                    flexGrow: key.width,
                    backgroundColor: `rgba(var(--accent-rgb), ${(
                      0.045 +
                      key.freq * 0.72
                    ).toFixed(3)})`,
                    color: hot ? "#05171c" : "rgba(236, 248, 250, 0.72)",
                  }}
                  title={`${key.label} · ${Math.round(key.freq * 2840)} 次`}
                >
                  {key.label}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="keyboard-note">
        <span className="keyboard-note__warm">
          <i />
          Backspace 热度偏高
        </span>
        <span>删除修正占全部输入 8.4%</span>
      </div>
    </div>
  );
}

function HourDensity({ days }: { days: DayRecord[] }) {
  const values = useMemo(() => buildHourDensity(days), [days]);
  const peak = values.indexOf(Math.max(...values));
  return (
    <div className="hour-density">
      <div className="hour-bars">
        {values.map((value, hour) => (
          <span
            key={hour}
            className={`hour-bar ${hour === peak ? "is-peak" : ""}`}
            style={{ height: `${Math.max(4, value * 100)}%` }}
            title={`${String(hour).padStart(2, "0")}:00 · 输入强度 ${Math.round(
              value * 100,
            )}%`}
          />
        ))}
      </div>
      <div className="hour-axis" aria-hidden="true">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
      <div className="hour-peak">
        <span className="hour-peak__dot" />
        黄金时段 {String(peak).padStart(2, "0")}:00–{String(peak + 1).padStart(2, "0")}
        :00
        <span className="hour-peak__hint">最近 7 天 · 输入密度</span>
      </div>
    </div>
  );
}
