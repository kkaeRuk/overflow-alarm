"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";

import { NO_POT, STATES } from "@/lib/config";
import { isNoPot } from "@/lib/potState";
import { useSessionStore } from "@/store/session";

/** 위험도 타임라인. 기준선 2개(주의/위험)와 마지막 값을 함께 보여 준다. */
export function RiskChart() {
  const riskSeries = useSessionStore((s) => s.riskSeries);
  const settings = useSessionStore((s) => s.settings);
  const latest = useSessionStore((s) => s.latest);

  const { data, lo, hi } = useMemo(() => {
    const windowSec = settings.chartWindowSec;
    const lastT = riskSeries.length ? riskSeries[riskSeries.length - 1].t : 0;
    const upper = Math.max(windowSec, lastT);
    const lower = Math.max(0, upper - windowSec);
    return {
      data: riskSeries
        .filter((point) => point.t >= lower)
        .map((point) => ({ t: point.t, risk: point.risk })),
      lo: lower,
      hi: upper,
    };
  }, [riskSeries, settings.chartWindowSec]);

  const lastPoint = data.length ? data[data.length - 1] : null;
  const noPot = isNoPot(latest);
  const currentRisk = latest?.risk ?? null;
  const lineColor = noPot
    ? NO_POT.barColor
    : currentRisk === null
      ? "#475569"
      : currentRisk >= settings.danger
        ? "#dc2626"
        : currentRisk >= settings.caution
          ? "#d97706"
          : "#334155";

  return (
    <section className="card p-3" aria-label="위험도 추이">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-800">
          위험도 추이 <span className="font-normal text-slate-400">(최근 {settings.chartWindowSec}초)</span>
        </h2>
        <div className="flex items-center gap-1.5 text-xs">
          {latest ? (
            <>
              <span
                aria-hidden
                className={`h-2.5 w-2.5 rounded-full ${
                  noPot ? NO_POT.dotClass : STATES[latest.state].dotClass
                }`}
              />
              <span className="text-slate-500">현재</span>
              <span className="font-bold tabular-nums text-slate-800">
                {noPot ? NO_POT.labelKo : latest.risk}
              </span>
            </>
          ) : (
            <span className="text-slate-400">데이터 없음</span>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <div className="mt-2 flex h-[170px] items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-400">
          모의 세션을 재생하면 위험도가 그려집니다.
        </div>
      ) : (
        <div className="mt-1 h-[170px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 18, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" />
              <XAxis
                dataKey="t"
                type="number"
                domain={[lo, hi]}
                allowDecimals={false}
                tickFormatter={(value: number) => `${value}s`}
                tick={{ fontSize: 10, fill: "#64748b" }}
                stroke="#cbd5e1"
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 20, 40, 60, 80, 100]}
                tick={{ fontSize: 10, fill: "#64748b" }}
                stroke="#cbd5e1"
              />
              <ReferenceLine
                y={settings.caution}
                stroke="#f59e0b"
                strokeDasharray="4 4"
                label={{
                  value: `주의 ${settings.caution}`,
                  position: "insideBottomRight",
                  fontSize: 10,
                  fill: "#b45309",
                }}
              />
              <ReferenceLine
                y={settings.danger}
                stroke="#dc2626"
                strokeDasharray="4 4"
                label={{
                  value: `위험 ${settings.danger}`,
                  position: "insideTopRight",
                  fontSize: 10,
                  fill: "#b91c1c",
                }}
              />
              <Line
                type="stepAfter"
                dataKey="risk"
                stroke={lineColor}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              {lastPoint ? (
                <ReferenceDot
                  x={lastPoint.t}
                  y={lastPoint.risk}
                  r={4}
                  fill={lineColor}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
              ) : null}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <p className="mt-1 text-[10px] text-slate-400">
        모의 세션·샘플의 값은 모의 데이터입니다. 웹캠·파일은 설정한 분석 주기마다 휴리스틱(또는 VLM)이 매긴
        위험도이고, 정확도·지연은 아직 측정하지 않았습니다. 냄비가 보이지 않는 순간(미탐지)은
        위험도 0으로 그립니다.
      </p>
    </section>
  );
}
