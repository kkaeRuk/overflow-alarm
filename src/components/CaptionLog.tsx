"use client";
/* eslint-disable @next/next/no-img-element -- ROI 크롭 미리보기는 canvas data URL이라 next/image 최적화 대상이 아니다. */

import { useState } from "react";

import { NO_POT, NO_POT_TEXT, STATE_ORDER, STATES, FRAME_SAMPLE } from "@/lib/config";
import { describeEvidence, liveSourceLabel } from "@/lib/evidence";
import { isNoPot } from "@/lib/potState";
import { formatClock, formatLatency } from "@/lib/util";
import { useSessionStore } from "@/store/session";

import { StateIcon } from "./StateIcon";

const VISIBLE_LIMIT = 20;

/** 캡션 로그. 최근 20건을 최신순으로 보여 주고, 행을 누르면 근거 필드를 펼친다. */
export function CaptionLog() {
  const logs = useSessionStore((s) => s.logs);
  const roiPreview = useSessionStore((s) => s.roiPreview);
  const lastSampleAt = useSessionStore((s) => s.lastSampleAt);
  const analysisIntervalSec = useSessionStore((s) => s.settings.analysisIntervalSec);
  const vlm = useSessionStore((s) => s.vlm);
  const vlmError = useSessionStore((s) => s.vlmError);
  const embeddingError = useSessionStore((s) => s.embeddingError);
  const hasKey = vlm.provider !== "none" && vlm.apiKey.trim() !== "";
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const rows = logs.slice(-VISIBLE_LIMIT).reverse();

  return (
    <section className="card flex min-h-0 flex-1 flex-col" aria-label="캡션 로그">
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-slate-300 bg-slate-100">
          {roiPreview ? (
            <img src={roiPreview} alt="ROI 크롭 미리보기" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[9px] text-slate-400">
              크롭 없음
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-slate-800">캡션 로그 (근거)</h2>
          <p className="text-[10px] text-slate-400">
            ROI 크롭 미리보기(64px) · 샘플링 {FRAME_SAMPLE.fps}fps · 분석 {analysisIntervalSec}초마다 ·
            {lastSampleAt
              ? ` 마지막 ${new Date(lastSampleAt).toLocaleTimeString("ko-KR", { hour12: false })}`
              : " 프레임 없음"}
          </p>
          <p className="text-[10px] text-slate-400">최근 {rows.length}건 · 최신순 · 행을 누르면 근거 펼침</p>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="px-3 py-6 text-center text-xs text-slate-400">
          아직 캡션이 없습니다. 모의 세션을 재생하거나 영상을 재생해 보세요.
        </p>
      ) : (
        <ul className="max-h-[42vh] min-h-0 divide-y divide-slate-100 overflow-y-auto">
          {rows.map((log) => {
            const noPot = isNoPot(log);
            const meta = noPot ? NO_POT : STATES[log.state];
            const expanded = expandedId === log.id;
            return (
              <li key={log.id}>
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : log.id)}
                  aria-expanded={expanded}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-[11px] text-slate-500">
                      {formatClock(log.t)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.chipClass}`}
                    >
                      <StateIcon name={meta.icon} className="h-3.5 w-3.5" />
                      {meta.labelKo}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      신뢰도 <span className="font-semibold">{log.confidence.toFixed(2)}</span>
                    </span>
                    {log.analyzer ? (
                      <span
                        className={`rounded px-1 text-[10px] font-semibold ${
                          log.analyzer === "vlm+embedding"
                            ? "bg-indigo-100 text-indigo-900"
                            : log.analyzer === "vlm"
                              ? "bg-violet-100 text-violet-900"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {liveSourceLabel(log.analyzer, { hasKey, vlmError, embeddingError })}
                      </span>
                    ) : null}
                    {log.hold ? (
                      <span className="rounded border border-dashed border-amber-500 px-1 text-[10px] font-semibold text-amber-700">
                        보류
                      </span>
                    ) : null}
                    {noPot ? (
                      <span className="rounded bg-slate-200 px-1 text-[10px] font-semibold text-slate-600">
                        {NO_POT.subLabelKo}
                      </span>
                    ) : null}
                    <span className="ml-auto font-mono text-[10px] text-slate-400">
                      {formatLatency(log.captionLatencyMs)}
                    </span>
                  </div>

                  <p className="mt-0.5 text-xs leading-snug text-slate-700">{log.captionKo}</p>

                  {expanded ? (
                    <div className="mt-2 rounded-md bg-slate-50 p-2">
                      <p className="font-mono text-[10px] leading-snug text-slate-500">
                        {log.captionEn}
                      </p>
                      {noPot ? (
                        <p className="mt-1.5 rounded bg-white px-2 py-1 text-[10px] leading-snug text-slate-600">
                          {NO_POT_TEXT.hint}
                        </p>
                      ) : (
                      <>
                      <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5">
                        {describeEvidence(log.evidence).map((item) => (
                          <div key={item.label} className="flex justify-between gap-2 text-[10px]">
                            <dt className="text-slate-500">{item.label}</dt>
                            <dd className="font-medium text-slate-700">{item.value}</dd>
                          </div>
                        ))}
                      </dl>

                      {/* 의미 임베딩 판정 근거: 5개 상태별 유사도와 softmax 확률 */}
                      <div className="mt-2 rounded border border-slate-200 bg-white px-2 py-1.5">
                        <p className="text-[10px] font-semibold text-slate-600">
                          {log.similarities
                            ? "상태별 의미 유사도 · 확률 (코사인 · softmax)"
                            : "상태별 확률"}
                        </p>
                        <ul className="mt-1 space-y-0.5">
                          {STATE_ORDER.map((code) => {
                            const probability = log.probs[code] ?? 0;
                            const similarity = log.similarities?.[code];
                            const isTop = log.state === code;
                            return (
                              <li key={code} className="flex items-center gap-1.5 text-[10px]">
                                <span
                                  className={`w-20 shrink-0 truncate ${
                                    isTop ? "font-bold text-slate-800" : "text-slate-500"
                                  }`}
                                >
                                  {code} {STATES[code].labelKo}
                                </span>
                                {similarity === undefined ? null : (
                                  <span className="w-14 shrink-0 font-mono text-slate-500">
                                    {similarity.toFixed(3)}
                                  </span>
                                )}
                                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded bg-slate-200">
                                  <span
                                    className="block h-full rounded bg-slate-500"
                                    style={{ width: `${Math.max(0, Math.min(100, probability * 100))}%` }}
                                  />
                                </span>
                                <span className="w-9 shrink-0 text-right font-mono text-slate-600">
                                  {Math.round(probability * 100)}%
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                        {log.analyzer === "vlm+embedding" ? (
                          <p className="mt-1 text-[10px] leading-snug text-slate-500">
                            VLM 힌트 {log.stateHint} · 임베딩 최상위 {log.embeddingTop ?? log.state}
                            {log.hold
                              ? ` — 캡션·임베딩 불일치로 판정 보류(표시는 위험한 쪽 ${log.state})`
                              : ""}
                          </p>
                        ) : null}
                      </div>
                      </>
                      )}

                      <p className="mt-1.5 text-[10px] text-slate-500">
                        {noPot
                          ? "위험도 — · 판정 미탐지 · "
                          : `위험도 ${log.risk} · 판정 ${log.state} · `}
                        {log.source === "mock"
                          ? "모의 데이터"
                          : `실시간 · ${liveSourceLabel(log.analyzer ?? null, { hasKey, vlmError, embeddingError })}`}
                      </p>

                      {/* 캡션에서 뺄 픽셀 수치는 판정 근거 줄에 그대로 남긴다 */}
                      {log.basis ? (
                        <p className="mt-1 rounded bg-white px-1.5 py-1 font-mono text-[10px] leading-snug text-slate-500">
                          판정 근거 · {log.basis}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
