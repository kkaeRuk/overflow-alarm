"use client";

import { useEffect, useRef, useState } from "react";

import { APP, HYSTERESIS_SEC, SETTINGS_BOUNDS, SOFTMAX_TAU } from "@/lib/config";
import { useSessionStore } from "@/store/session";

function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  // 입력 중에는 문자열을 그대로 두고, 포커스를 벗어날 때(또는 Enter) 반영한다.
  // 그래야 "60"을 지우고 "50"을 치는 동안 값이 중간에 잘리지 않는다.
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);

  return (
    <div>
      <label htmlFor={id} className="text-xs font-semibold text-slate-700">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          className="field w-24"
          value={focused ? draft : String(value)}
          min={min}
          max={max}
          step={1}
          onFocus={() => {
            setDraft(String(value));
            setFocused(true);
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            const next = Number(draft);
            if (draft.trim() !== "" && Number.isFinite(next)) onChange(next);
            setFocused(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <span className="text-xs text-slate-500">{unit}</span>
      </div>
      <p className="mt-1 text-[10px] leading-snug text-slate-400">{hint}</p>
    </div>
  );
}

export function SettingsPanel() {
  const open = useSessionStore((s) => s.settingsOpen);
  const setOpen = useSessionStore((s) => s.setSettingsOpen);
  const settings = useSessionStore((s) => s.settings);
  const updateSettings = useSessionStore((s) => s.updateSettings);
  const resetSettings = useSessionStore((s) => s.resetSettings);
  const resetRoi = useSessionStore((s) => s.resetRoi);
  const resetMock = useSessionStore((s) => s.resetMock);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="h-full w-full max-w-sm overflow-y-auto bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h2 id="settings-title" className="text-base font-bold">
              설정
            </h2>
            <p className="text-[11px] text-slate-500">
              임계값은 여기서만 바뀝니다. 컴포넌트에는 숫자를 두지 않았습니다.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="btn"
            onClick={() => setOpen(false)}
            aria-label="설정 닫기"
          >
            닫기
          </button>
        </div>

        <div className="space-y-5 px-4 py-4">
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">위험도 기준선</h3>
            <NumberField
              id="caution"
              label="주의 기준선"
              hint="차트에 주의선으로 표시됩니다. 초기값은 설계서 §3.3의 60입니다."
              value={settings.caution}
              min={SETTINGS_BOUNDS.caution.min}
              max={SETTINGS_BOUNDS.caution.max}
              unit="점 (0~100)"
              onChange={(value) => updateSettings({ caution: value })}
            />
            <NumberField
              id="danger"
              label="위험 기준선"
              hint="위험 기준선은 항상 주의 기준선보다 높게 유지됩니다. 초기값 85."
              value={settings.danger}
              min={SETTINGS_BOUNDS.danger.min}
              max={SETTINGS_BOUNDS.danger.max}
              unit="점 (0~100)"
              onChange={(value) => updateSettings({ danger: value })}
            />
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">분석</h3>
            <NumberField
              id="analysisFps"
              label="프레임 샘플링 주기"
              hint="영상에서 초당 몇 장을 꺼낼지입니다. 캡션 호출 주기는 3단계에서 따로 제한합니다."
              value={settings.analysisFps}
              min={SETTINGS_BOUNDS.analysisFps.min}
              max={SETTINGS_BOUNDS.analysisFps.max}
              unit="fps"
              onChange={(value) => updateSettings({ analysisFps: value })}
            />
            <NumberField
              id="chartWindow"
              label="차트 표시 구간"
              hint="위험도 차트에 보이는 최근 구간입니다."
              value={settings.chartWindowSec}
              min={SETTINGS_BOUNDS.chartWindowSec.min}
              max={SETTINGS_BOUNDS.chartWindowSec.max}
              unit="초"
              onChange={(value) => updateSettings({ chartWindowSec: value })}
            />
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">초기화</h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" onClick={resetRoi}>
                ROI 초기화
              </button>
              <button type="button" className="btn" onClick={resetMock}>
                모의 세션 리셋
              </button>
              <button type="button" className="btn" onClick={resetSettings}>
                설정 기본값 복원
              </button>
            </div>
            <p className="text-[10px] text-slate-400">
              설정값은 화면을 새로 고치면 기본값으로 돌아갑니다(1~2단계 범위).
            </p>
          </section>

          <section className="rounded-lg bg-slate-50 p-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              판정 파라미터 (읽기 전용)
            </h3>
            <dl className="mt-2 space-y-1 text-[11px] text-slate-600">
              <div className="flex justify-between gap-2">
                <dt>softmax τ</dt>
                <dd className="font-mono">{SOFTMAX_TAU}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>히스테리시스</dt>
                <dd className="font-mono">
                  진입 {HYSTERESIS_SEC.enter}s / 해제 {HYSTERESIS_SEC.exit}s
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>프로토타입 문장</dt>
                <dd className="font-mono">4개 + SMOKE</dd>
              </div>
            </dl>
            <p className="mt-2 text-[10px] leading-snug text-slate-400">
              판정식과 프로토타입 문장은 src/lib/config.ts에 있습니다.
            </p>
          </section>

          <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] leading-snug text-amber-800">
            {APP.stage} 범위: {APP.stageNote} 성능 수치(지연·정확도)는 아직 측정하지 않았으므로 화면
            어디에도 실측값으로 쓰지 않았습니다.
          </p>
        </div>
      </div>
    </div>
  );
}
