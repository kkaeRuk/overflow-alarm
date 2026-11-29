"use client";

import { STATE_ALERTS, STATES } from "@/lib/config";
import { liveSourceLabel } from "@/lib/evidence";
import { isNoPot } from "@/lib/potState";
import { useSessionStore } from "@/store/session";

import { StateIcon } from "./StateIcon";

/**
 * 지금 할 일을 한 줄로 알리는 경고 띠.
 * S3(넘침)·S4(수분 증발·탄화)에서만 뜨고, 모의 데이터면 그 사실을 함께 적는다.
 */
export function AlertBanner() {
  const latest = useSessionStore((s) => s.latest);
  const mode = useSessionStore((s) => s.mode);
  const liveSource = useSessionStore((s) => s.liveSource);
  const sampleLive = useSessionStore((s) => s.sampleLive);
  const vlm = useSessionStore((s) => s.vlm);
  const vlmError = useSessionStore((s) => s.vlmError);
  const embeddingError = useSessionStore((s) => s.embeddingError);

  if (!latest) return null;
  // 미탐지(냄비 화면 아님)에는 S0~S4 경고를 띄우지 않는다.
  if (isNoPot(latest)) return null;
  const alert = STATE_ALERTS[latest.state];
  if (!alert) return null;

  const meta = STATES[latest.state];
  const tone =
    latest.state === "S4"
      ? "border-stone-900 bg-stone-900 text-stone-50"
      : "border-red-600 bg-red-600 text-white";
  const simulated = mode === "mock" || (mode === "sample" && !sampleLive);
  const hasKey = vlm.provider !== "none" && vlm.apiKey.trim() !== "";
  const sourceText = liveSourceLabel(liveSource, { hasKey, vlmError, embeddingError });

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`mx-3 mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 shadow-sm ${tone}`}
    >
      <StateIcon name={meta.icon} className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold leading-tight">{alert.title}</p>
        <p className="mt-0.5 text-[11px] leading-snug opacity-90">{alert.detail}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-right">
        <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold">
          {meta.labelKo} · {latest.risk}
        </span>
        {simulated ? (
          <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px]">모의 알림</span>
        ) : (
          <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px]">
            실시간 · {sourceText}
          </span>
        )}
      </div>
    </div>
  );
}
