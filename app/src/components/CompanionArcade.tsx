import { useEffect, useMemo, useRef, useState } from "react";
import type { DayRecord, KpmGameSkin, SceneId } from "../types";
import {
  computeCareerOrbitStats,
  resolveOrbitStatus,
  skinLabel,
  skinUnitLabel,
} from "../lib/kpmGame";
import { OrbitCompanion } from "./OrbitCompanion";
import { Icon } from "./icons";

export function CompanionArcade({
  days,
  liveState,
  scene,
  skin,
  lowPower = false,
  onSelectSkin,
}: {
  days: DayRecord[];
  liveState?: DesktopState | null;
  scene: SceneId;
  skin: KpmGameSkin;
  lowPower?: boolean;
  onSelectSkin: (skin: KpmGameSkin) => void;
}) {
  const focusing = liveState?.mode === "focusing";
  const allSessions = useMemo(() => days.flatMap((d) => d.sessions), [days]);
  const liveDist = focusing ? liveState?.orbitDistance ?? 0 : 0;
  const career = useMemo(
    () => computeCareerOrbitStats(allSessions, liveDist),
    [allSessions, liveDist],
  );

  // Interactive sandbox state when idle so user can play & test anytime
  const [sandboxDist, setSandboxDist] = useState(16.4);
  const [sandboxKpm, setSandboxKpm] = useState(0);
  const [sandboxResSec, setSandboxResSec] = useState(0);
  const [viewMode, setViewMode] = useState<"live" | "career">("live");
  const [sandboxText, setSandboxText] = useState("");
  const keyTimesRef = useRef<number[]>([]);

  useEffect(() => {
    if (focusing) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      const cutoff = now - 6000;
      keyTimesRef.current = keyTimesRef.current.filter((t) => t >= cutoff);
      const count = keyTimesRef.current.length;
      const estimatedKpm = Math.min(240, Math.round((count / 6) * 60));
      setSandboxKpm(estimatedKpm);
      if (estimatedKpm >= 20) {
        const resBoost = estimatedKpm >= 95 && estimatedKpm <= 230;
        setSandboxResSec((prev) => (resBoost ? Math.min(20, prev + 1) : 0));
        setSandboxDist((prev) =>
          Number(
            (
              prev +
              (0.016 + (estimatedKpm / 120) * 0.05) * (resBoost ? 1.15 : 1)
            ).toFixed(2),
          ),
        );
      } else {
        setSandboxResSec(0);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [focusing]);

  const activeDistance = focusing
    ? liveDist
    : viewMode === "career"
      ? career.totalDistance
      : sandboxDist;
  const activeKpm = focusing ? liveState?.kpm ?? 0 : sandboxKpm;
  const activeResSec = focusing
    ? liveState?.orbitResonanceSec ?? 0
    : sandboxResSec;
  const careerStatus = resolveOrbitStatus({
    distance: career.totalDistance,
    kpm: activeKpm,
    scene,
    skin,
  });

  const handleSandboxKeyDown = () => {
    keyTimesRef.current.push(Date.now());
  };

  return (
    <div className="companion-arcade">
      <div className="companion-stats">
        <div className="companion-stat-pill">
          <span>历史总里程</span>
          <b>
            {career.totalDistance.toFixed(1)} {skinUnitLabel(skin)}
          </b>
          <small>
            累计 {career.sessionCount} 轮 · 最高 Lv.{careerStatus.level}
          </small>
        </div>
        <div className="companion-stat-pill">
          <span>单轮最远纪录</span>
          <b>
            {career.bestSessionDistance.toFixed(1)} {skinUnitLabel(skin)}
          </b>
          <small>当前世界：{skinLabel(skin)}</small>
        </div>
        <div className="companion-stat-pill">
          <span>{focusing ? "真实推进中" : "预览视图"}</span>
          <b>{focusing ? `${liveKpmLabel(liveState?.kpm ?? 0)}` : viewMode === "career" ? "总里程巡展" : `试打 ${sandboxKpm} KPM`}</b>
          <div className="companion-view-switch">
            {!focusing && (
              <>
                <button
                  type="button"
                  className={viewMode === "live" ? "is-active" : ""}
                  onClick={() => setViewMode("live")}
                >
                  互动沙盒
                </button>
                <button
                  type="button"
                  className={viewMode === "career" ? "is-active" : ""}
                  onClick={() => setViewMode("career")}
                >
                  累计成果
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <OrbitCompanion
        distance={activeDistance}
        careerDistance={career.totalDistance}
        kpm={activeKpm}
        deleteRate={focusing ? liveState?.deleteRate : 0}
        scene={focusing ? liveState?.scene ?? scene : "writing"}
        paused={focusing ? liveState?.paused : false}
        lowPower={lowPower}
        skin={skin}
        velocity={focusing ? liveState?.orbitVelocity : undefined}
        resonanceSec={activeResSec}
        onSelectSkin={onSelectSkin}
      />

      {!focusing && (
        <div className="companion-sandbox">
          <div className="companion-sandbox__input">
            <Icon name="keyboard" size={14} />
            <input
              type="text"
              value={sandboxText}
              onKeyDown={handleSandboxKeyDown}
              onChange={(event) => setSandboxText(event.target.value)}
              placeholder="在此随意敲击键盘测试：实时感受 95+ KPM 共振充能与形态进化（不保存内容）"
              aria-label="心流伴学节律试打输入框"
            />
          </div>
          <div className="companion-sandbox__actions">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                setViewMode("live");
                setSandboxDist((prev) => Number((prev + 6).toFixed(1)));
              }}
              title="直接向前推进 6 个单位，快速预览下一阶外观进化"
            >
              进阶 +6
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                setViewMode("live");
                setSandboxDist(0);
                setSandboxKpm(0);
                setSandboxResSec(0);
                setSandboxText("");
                keyTimesRef.current = [];
              }}
            >
              重置
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function liveKpmLabel(kpm: number): string {
  return `${kpm} KPM`;
}
