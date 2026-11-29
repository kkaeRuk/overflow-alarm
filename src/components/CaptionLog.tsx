"use client";
/* eslint-disable @next/next/no-img-element -- ROI 크롭 미리보기는 canvas data URL이라 next/image 최적화 대상이 아니다. */

import { useState } from "react";

import { STATES } from "@/lib/config";
import { describeEvidence } from "@/lib/evidence";
import { formatClock, formatLatency } from "@/lib/util";
import { useSessionStore } from "@/store/session";

import { StateIcon } from "./StateIcon";

const VISIBLE_LIMIT = 20;

/** 캡션 로그. 최근 20건을 최신순으로 보여 주고, 행을 누르면 근거 필드를 펼친다. */
export function CaptionLog() {
  const logs = useSessionStore((s) => s.logs);
  const roiPreview = useSessionStore((s) => s.roiPreview);
  const lastSampleAt = useSessionStore((s) => s.lastSampleAt);
  const analysisFps = useSessionStore((s) => s.settings.analysisFps);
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
            ROI 크롭 미리보기(64px) · 샘플링 {analysisFps}fps ·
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
            const meta = STATES[log.state];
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
                          log.analyzer === "vlm"
                            ? "bg-indigo-100 text-indigo-900"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {log.analyzer === "vlm" ? "VLM" : "휴리스틱"}
                      </span>
                    ) : null}
                    {log.hold ? (
                      <span className="rounded border border-dashed border-amber-500 px-1 text-[10px] font-semibold text-amber-700">
                        보류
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
                      <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5">
                        {describeEvidence(log.evidence).map((item) => (
                          <div key={item.label} className="flex justify-between gap-2 text-[10px]">
                            <dt className="text-slate-500">{item.label}</dt>
                            <dd className="font-medium text-slate-700">{item.value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="mt-1.5 text-[10px] text-slate-500">
                        위험도 {log.risk} · 판정 {log.state} ·{" "}
                        {log.source === "mock"
                          ? "모의 데이터"
                          : log.analyzer === "vlm"
                            ? "실시간 · VLM"
                            : "실시간 · 휴리스틱"}
                      </p>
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
