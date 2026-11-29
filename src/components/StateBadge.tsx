"use client";

import { APP, NO_POT, NO_POT_TEXT, STATES, STATE_ORDER } from "@/lib/config";
import { liveSourceLabel } from "@/lib/evidence";
import { isNoPot } from "@/lib/potState";
import { formatPercent } from "@/lib/util";
import { useSessionStore } from "@/store/session";

import { StateIcon } from "./StateIcon";

/**
 * 상태 배지. 색 + 서로 다른 아이콘 + 텍스트 3중 표기(WCAG 1.4.1).
 * compact는 상단 바용, 기본형은 우측 패널용.
 */
export function StateBadge({ compact = false }: { compact?: boolean }) {
  const latest = useSessionStore((s) => s.latest);
  const caption = useSessionStore((s) => s.latestCaption);
  const mode = useSessionStore((s) => s.mode);
  const liveSource = useSessionStore((s) => s.liveSource);
  const vlm = useSessionStore((s) => s.vlm);
  const vlmError = useSessionStore((s) => s.vlmError);
  const embeddingError = useSessionStore((s) => s.embeddingError);
  const sampleLive = useSessionStore((s) => s.sampleLive);
  const hasKey = vlm.provider !== "none" && vlm.apiKey.trim() !== "";
  const sourceText = liveSourceLabel(liveSource, { hasKey, vlmError, embeddingError });
  const liveMode = mode === "webcam" || mode === "file" || (mode === "sample" && sampleLive);
  // 모의 데이터(모의 세션·샘플 타임라인 데모)의 확률은 만들어 낸 값이므로 단계별 %를 숨긴다.
  const simulated = mode === "mock" || (mode === "sample" && !sampleLive);

  if (!latest) {
    if (compact) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500">
          <StateIcon name="pending" className="h-4 w-4" />
          대기 중
        </span>
      );
    }
    return (
      <section className="card p-3" aria-label="현재 상태">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <StateIcon name="pending" className="h-7 w-7" />
          </span>
          <div>
            <p className="text-lg font-bold text-slate-700">대기 중</p>
            <p className="text-xs text-slate-500">
              모의 세션을 재생하거나 영상을 재생하면 상태가 표시됩니다.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const meta = isNoPot(latest) ? NO_POT : STATES[latest.state];
  const noPot = isNoPot(latest);
  const confidence = caption?.confidence ?? 0;

  if (compact) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${meta.chipClass}`}
        aria-label={
          noPot
            ? `현재 상태 ${NO_POT.labelKo} — ${NO_POT.subLabelKo}. 5단계 판정 없음`
            : `현재 상태 ${meta.labelKo} (${meta.code}), 위험도 ${latest.risk}`
        }
      >
        <StateIcon name={meta.icon} className="h-4 w-4" />
        {meta.labelKo}
        <span className="text-[10px] font-normal opacity-80">
          {noPot ? NO_POT.subLabelKo : meta.code}
        </span>
      </span>
    );
  }

  return (
    <section className="card p-3" aria-label="현재 상태">
      <div className="flex items-start gap-3">
        <span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg ${meta.chipClass}`}
        >
          <StateIcon name={meta.icon} className="h-7 w-7" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 className="text-xl font-bold leading-tight">{meta.labelKo}</h2>
            <span className="font-mono text-xs font-semibold text-slate-500">{meta.code}</span>
            {noPot ? (
              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                {NO_POT.subLabelKo}
              </span>
            ) : null}
            <span className="text-xs text-slate-500">지금 할 일 · {meta.actionKo}</span>
          </div>

          <dl className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <div className="flex items-center gap-1">
              <dt className="text-slate-500">신뢰도</dt>
              <dd className="font-semibold text-slate-800">{formatPercent(confidence)}</dd>
            </div>
            <div className="flex items-center gap-1">
              <dt className="text-slate-500">위험도</dt>
              <dd className="font-semibold text-slate-800">{noPot ? "—" : latest.risk}</dd>
            </div>
            <div>
              {noPot ? (
                <span className="rounded border border-dashed border-slate-400 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-600">
                  5단계 판정 없음 (미탐지)
                </span>
              ) : latest.hold ? (
                <span className="rounded border border-dashed border-amber-500 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                  판정 보류 (캡션·임베딩 불일치
                  {latest.hint
                    ? `: VLM ${latest.hint} / 임베딩 ${latest.embeddingTop ?? latest.state}`
                    : ""}
                  )
                </span>
              ) : (
                <span className="text-slate-400">판정 보류 없음</span>
              )}
            </div>
            {mode === "mock" ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600">
                {APP.mockBadge}
              </span>
            ) : null}
            {liveMode && liveSource ? (
              <span
                className={`rounded px-1.5 py-0.5 font-semibold ${
                  liveSource === "vlm+embedding"
                    ? "bg-indigo-100 text-indigo-900"
                    : liveSource === "vlm"
                      ? "bg-violet-100 text-violet-900"
                      : "bg-slate-100 text-slate-600"
                }`}
                title="이 판정을 만든 경로"
              >
                판정 출처 · {sourceText}
              </span>
            ) : null}
          </dl>

          {noPot ? (
            <p className="mt-1.5 text-[11px] leading-snug text-slate-500">{NO_POT_TEXT.hint}</p>
          ) : null}
        </div>
      </div>

      {/* 5단계 판정을 한 줄로: 단계마다 사용자가 할 행동이 다르다는 것을 화면에서 보여 준다 */}
      <ol className="mt-3 grid grid-cols-5 gap-1">
        {STATE_ORDER.map((code) => {
          const s = STATES[code];
          const active = !noPot && latest.state === code;
          return (
            <li
              key={code}
              aria-current={active ? "true" : undefined}
              className={`flex items-center gap-1 rounded-md px-1.5 py-1.5 text-[10px] font-semibold ${
                active ? s.chipClass : "bg-slate-50 text-slate-400 ring-1 ring-slate-200"
              }`}
            >
              <StateIcon name={s.icon} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{s.labelKo}</span>
              {simulated || noPot ? null : (
                <span className="ml-auto font-mono text-[9px] font-normal opacity-80">
                  {Math.round((latest.probs[code] ?? 0) * 100)}%
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* 임베딩 판정일 때는 5개 상태별 코사인 유사도도 함께 남긴다(판정 근거). */}
      {!noPot && latest.similarities ? (
        <p className="mt-1.5 font-mono text-[10px] leading-snug text-slate-500">
          임베딩 유사도{" "}
          {STATE_ORDER.map((code) => `${code} ${latest.similarities![code].toFixed(3)}`).join(" · ")}
        </p>
      ) : null}
    </section>
  );
}
