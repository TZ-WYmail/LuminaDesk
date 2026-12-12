import type { BreakVisualKind } from "../lib/restRoutines";

export function BreakVisual({
  kind,
  lowPower = false,
  breathPhase,
}: {
  kind: BreakVisualKind;
  lowPower?: boolean;
  breathPhase?: "inhale" | "hold" | "exhale";
}) {
  return (
    <div
      className={`break-visual ${lowPower ? "is-low-power" : ""}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 120 96" width="120" height="96">
        {kind === "eye-brow" || kind === "eye-bridge" || kind === "eye-cheek" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M34 52c8-16 44-16 52 0" opacity="0.35" />
            <path d="M36 42c6-4 13-4 18 0" opacity="0.72" />
            <path d="M66 42c5-4 12-4 18 0" opacity="0.72" />
            <ellipse cx="45" cy="52" rx="8" ry="4.5" opacity="0.65" />
            <ellipse cx="75" cy="52" rx="8" ry="4.5" opacity="0.65" />
            <path d="M60 45v16" opacity="0.3" />
            {kind === "eye-brow" && (
              <>
                <circle className="bv-pulse" cx="52" cy="40" r="4" fill="currentColor" opacity="0.88" />
                <circle className="bv-pulse" cx="68" cy="40" r="4" fill="currentColor" opacity="0.88" />
              </>
            )}
            {kind === "eye-bridge" && (
              <>
                <circle className="bv-pulse" cx="55.5" cy="49" r="3.6" fill="currentColor" opacity="0.88" />
                <circle className="bv-pulse" cx="64.5" cy="49" r="3.6" fill="currentColor" opacity="0.88" />
              </>
            )}
            {kind === "eye-cheek" && (
              <>
                <circle className="bv-pulse" cx="45" cy="61" r="3.6" fill="currentColor" opacity="0.88" />
                <circle className="bv-pulse" cx="75" cy="61" r="3.6" fill="currentColor" opacity="0.88" />
                <circle className="bv-pulse" cx="30" cy="49" r="3" fill="currentColor" opacity="0.55" />
                <circle className="bv-pulse" cx="90" cy="49" r="3" fill="currentColor" opacity="0.55" />
              </>
            )}
          </g>
        ) : kind === "eye-track" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path
              d="M26 48c0-15 24-15 34 0s34 15 34 0-24-15-34 0-34 15-34 0z"
              strokeDasharray="3 4"
              opacity="0.36"
            />
            <circle cx="26" cy="48" r="2.5" opacity="0.45" />
            <circle cx="94" cy="48" r="2.5" opacity="0.45" />
            <circle
              className="bv-orbit-dot"
              cx="60"
              cy="48"
              r="5.2"
              fill="currentColor"
              opacity="0.92"
            />
          </g>
        ) : kind === "far-gaze" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M16 68c16-14 28-18 42-6l16-14 30 20" opacity="0.55" />
            <path d="M14 74h92" opacity="0.28" />
            <circle cx="82" cy="30" r="8" opacity="0.72" />
            <path d="M30 34c8-6 18-6 26 0" opacity="0.45" />
            <path d="M36 42h14" opacity="0.45" />
          </g>
        ) : kind === "neck-left" || kind === "neck-right" ? (
          <g
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            transform={kind === "neck-right" ? "translate(120 0) scale(-1 1)" : undefined}
          >
            <path d="M38 78c2-12 10-18 22-18s20 6 22 18" opacity="0.45" />
            <circle cx="52" cy="34" r="10.5" opacity="0.88" />
            <path d="M56 44l3 16" opacity="0.82" />
            <path className="bv-pulse" d="M63 45c6 3 9 8 10 14" strokeWidth="2.4" opacity="0.95" />
            <path d="M40 31c-6-2-9 2-8 6" opacity="0.65" />
          </g>
        ) : kind === "cat-cow" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M24 62c14-18 36-18 52-4 7 6 14 4 20-2" opacity="0.88" />
            <path d="M24 68c14-8 36-8 52 2" strokeDasharray="3 4" opacity="0.38" />
            <circle cx="24" cy="54" r="6" opacity="0.75" />
            <path className="bv-pulse" d="M50 38v-10m0 0-4 4m4-4 4 4" opacity="0.9" />
          </g>
        ) : kind === "chest-open" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <circle cx="60" cy="28" r="9.5" opacity="0.82" />
            <path d="M42 46c10-5 26-5 36 0" opacity="0.88" />
            <path d="M42 46l-10 16 18 10M78 46l10 16-18 10" opacity="0.65" />
            <path className="bv-pulse" d="M34 38c-6 4-6 12 0 16M86 38c6 4 6 12 0 16" opacity="0.9" />
          </g>
        ) : kind === "wrist-stretch" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M20 56h42l12-18" opacity="0.88" />
            <path d="M62 56l14 14" opacity="0.45" />
            <path className="bv-pulse" d="M76 34c-6-4-12-2-14 4" opacity="0.92" />
            <circle cx="74" cy="38" r="3" fill="currentColor" opacity="0.85" />
          </g>
        ) : kind === "breath" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle
              cx="60"
              cy="48"
              r={breathPhase === "inhale" ? 30 : breathPhase === "hold" ? 28 : 19}
              opacity="0.36"
              style={{ transition: lowPower ? "none" : "r 1.4s ease-in-out" }}
            />
            <circle
              cx="60"
              cy="48"
              r={breathPhase === "inhale" ? 20 : breathPhase === "hold" ? 19 : 11}
              fill="currentColor"
              fillOpacity="0.16"
              opacity="0.9"
              style={{ transition: lowPower ? "none" : "r 1.4s ease-in-out" }}
            />
          </g>
        ) : kind === "hydrate" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M42 28h36l-4 44a4 4 0 0 1-4 4H50a4 4 0 0 1-4-4z" opacity="0.72" />
            <path className="bv-pulse" d="M45 50c8-4 22 4 30 0v18a2 2 0 0 1-2 2H47a2 2 0 0 1-2-2z" fill="currentColor" fillOpacity="0.22" opacity="0.9" />
          </g>
        ) : kind === "heel-raise" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M22 74h76" opacity="0.32" />
            <path d="M42 28v26l-10 16h18M74 28v26l-10 16h18" opacity="0.82" />
            <path className="bv-pulse" d="M60 24v12m0-12-4 4m4-4 4 4" opacity="0.95" />
          </g>
        ) : (
          <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M22 38c14-6 26 6 42 0s20-4 32 2" opacity="0.8" />
            <path d="M18 52c18 6 30-6 48 0s18 4 30-2" opacity="0.6" />
            <path className="bv-pulse" d="M30 66c14-4 26 4 44-1" opacity="0.88" />
          </g>
        )}
      </svg>
    </div>
  );
}
