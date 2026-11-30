"use client";

import { useEffect, useRef, useState } from "react";

import { APP, HELP_TEXT, HYSTERESIS_SEC, SETTINGS_BOUNDS, SOFTMAX_TAU, SPEECH, VLM } from "@/lib/config";
import { defaultEmbeddingModel } from "@/lib/embeddingClient";
import { ntfyRemoteAlert } from "@/lib/adapters/remoteAlert";
import {
  copyToClipboard,
  currentAppUrl,
  formatClockOfDay,
  remoteReceiveUrl,
} from "@/lib/remoteAlert";
import { sendTestAlert } from "@/lib/useRemoteAlertSender";
import { isVoiceSupported, sharedSpeechAnnouncer } from "@/lib/speech";
import { defaultModel, type VlmProvider } from "@/lib/vlmClient";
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
  const vlm = useSessionStore((s) => s.vlm);
  const updateVlm = useSessionStore((s) => s.updateVlm);
  const clearVlmKey = useSessionStore((s) => s.clearVlmKey);
  const vlmError = useSessionStore((s) => s.vlmError);
  const remote = useSessionStore((s) => s.remote);
  const remoteStatus = useSessionStore((s) => s.remoteStatus);
  const updateRemote = useSessionStore((s) => s.updateRemote);
  const newRemoteRoom = useSessionStore((s) => s.newRemoteRoom);
  const setRemoteStatus = useSessionStore((s) => s.setRemoteStatus);
  const speechEnabled = useSessionStore((s) => s.speechEnabled);
  const setSpeechEnabled = useSessionStore((s) => s.setSpeechEnabled);
  const [remoteCopied, setRemoteCopied] = useState<"idle" | "ok" | "fail">("idle");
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
              id="analysisInterval"
              label="분석 주기"
              hint="몇 초마다 ROI 한 장을 분석할지입니다. VLM도 같은 주기로 호출합니다(짧을수록 반응이 빠르고 호출 비용이 늘어납니다)."
              value={settings.analysisIntervalSec}
              min={SETTINGS_BOUNDS.analysisIntervalSec.min}
              max={SETTINGS_BOUNDS.analysisIntervalSec.max}
              unit="초"
              onChange={(value) => updateSettings({ analysisIntervalSec: value })}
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
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              원격 알림 (다른 폰으로)
            </h3>
            <label
              htmlFor="remote-enabled"
              className="flex items-center gap-2 text-xs font-semibold text-slate-700"
            >
              <input
                id="remote-enabled"
                type="checkbox"
                className="h-4 w-4"
                checked={remote.enabled}
                onChange={(event) => updateRemote({ enabled: event.target.checked })}
              />
              원격 알림 켜기
            </label>
            <div>
              <label htmlFor="remote-room" className="text-xs font-semibold text-slate-700">
                방 코드(채널명)
              </label>
              <input
                id="remote-room"
                type="text"
                className="field mt-1 font-mono text-xs"
                value={remote.room}
                placeholder="pot-alarm-a3k9x2"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => updateRemote({ room: event.target.value })}
              />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-xs" onClick={newRemoteRoom}>
                  새 코드 생성
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={!remote.room}
                  onClick={async () => {
                    const link = remoteReceiveUrl(remote.room, currentAppUrl());
                    setRemoteCopied((await copyToClipboard(link)) ? "ok" : "fail");
                  }}
                >
                  {remoteCopied === "ok" ? "복사됨" : "수신 링크 복사"}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => void sendTestAlert(ntfyRemoteAlert, remote.room, setRemoteStatus)}
                >
                  테스트 알림 보내기
                </button>
              </div>
              {remote.room ? (
                <p className="mt-1 break-all font-mono text-[10px] text-slate-500">
                  {remoteReceiveUrl(remote.room, currentAppUrl())}
                </p>
              ) : null}
              {remoteCopied === "fail" ? (
                <p className="mt-1 text-[10px] text-amber-800">
                  브라우저가 클립보드 복사를 막았습니다. 위 링크를 길게 눌러 복사해 주세요.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="remote-level" className="text-xs font-semibold text-slate-700">
                알림 기준
              </label>
              <select
                id="remote-level"
                className="field mt-1"
                value={remote.level}
                onChange={(event) =>
                  updateRemote({ level: event.target.value === "high" ? "high" : "all" })
                }
              >
                <option value="all">매 단계 변경 시</option>
                <option value="high">주의·위험(S2 이상)만</option>
              </select>
            </div>
            {remoteStatus.kind !== "idle" ? (
              <p
                aria-live="polite"
                className={`rounded border px-1.5 py-1 text-[10px] leading-snug ${
                  remoteStatus.kind === "error"
                    ? "border-red-300 bg-red-50 text-red-800"
                    : "border-slate-200 bg-slate-50 text-slate-600"
                }`}
              >
                {remoteStatus.kind === "sending"
                  ? "테스트 알림을 보내는 중…"
                  : remoteStatus.kind === "ok"
                    ? `보냈습니다${remoteStatus.at ? ` · ${formatClockOfDay(remoteStatus.at)}` : ""}`
                    : `보내지 못했습니다 · ${remoteStatus.message ?? "이유 없음"}`}
              </p>
            ) : null}
            <p className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-slate-600">
              {HELP_TEXT.remote}
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              음성 안내 (한국어)
            </h3>
            <label
              htmlFor="speech-enabled"
              className="flex items-center gap-2 text-xs font-semibold text-slate-700"
            >
              <input
                id="speech-enabled"
                type="checkbox"
                className="h-4 w-4"
                checked={speechEnabled}
                onChange={(event) => {
                  const next = event.target.checked;
                  setSpeechEnabled(next);
                  // 켜는 클릭 안에서 한 마디 읽어 iOS Safari 오디오 잠금까지 함께 푼다.
                  if (next) sharedSpeechAnnouncer().announce(SPEECH.enabledLine);
                  else sharedSpeechAnnouncer().cancel();
                }}
              />
              상태가 바뀌면 한국어 음성으로 알려 주기
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => sharedSpeechAnnouncer().announce(SPEECH.testLine)}
              >
                음성 테스트
              </button>
              <span className="text-[10px] text-slate-500">
                {isVoiceSupported()
                  ? "S1 예열·S2 끓음·S3 넘침·S4 탄화를 읽습니다. S0는 무음입니다."
                  : "이 브라우저에서는 음성 안내를 재생할 수 없어 조용히 넘어갑니다."}
              </span>
            </div>
            <p className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-slate-600">
              미리 녹음한 한국어 안내 음성을 재생합니다(재생이 안 되면 브라우저 음성 합성으로 대신 읽습니다).
              소리 크기는 기기 볼륨을 따르고, iPhone의 무음 모드에서는 들리지 않을 수 있습니다.
              수신 탭에서는 받은 알림의 단계가 바뀔 때 읽고, `음소거`를 누르면 경고음과 음성 안내가 함께 꺼집니다.
            </p>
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
              기준선·분석 설정은 화면을 새로 고치면 기본값으로 돌아갑니다. 아래 VLM 설정만 브라우저에
              저장됩니다.
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              VLM 캡션 (선택)
            </h3>
            <div>
              <label htmlFor="vlm-provider" className="text-xs font-semibold text-slate-700">
                제공자
              </label>
              <select
                id="vlm-provider"
                className="field mt-1"
                value={vlm.provider}
                onChange={(event) => {
                  const provider = event.target.value as VlmProvider;
                  const knownDefaults: string[] = [VLM.defaultModel.openai, VLM.defaultModel.gemini];
                  const keepModel =
                    vlm.model.trim() !== "" && !knownDefaults.includes(vlm.model.trim());
                  updateVlm({
                    provider,
                    model:
                      provider === "none"
                        ? vlm.model
                        : keepModel
                          ? vlm.model
                          : defaultModel(provider),
                  });
                }}
              >
                {VLM.providers.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="vlm-model" className="text-xs font-semibold text-slate-700">
                모델명
              </label>
              <input
                id="vlm-model"
                type="text"
                className="field mt-1 font-mono text-xs"
                value={vlm.model}
                spellCheck={false}
                autoComplete="off"
                placeholder={
                  vlm.provider === "none"
                    ? "제공자를 고르면 기본 모델명이 채워집니다"
                    : VLM.defaultModel[vlm.provider]
                }
                onChange={(event) => updateVlm({ model: event.target.value })}
                disabled={vlm.provider === "none"}
              />
            </div>
            <div>
              <label htmlFor="vlm-key" className="text-xs font-semibold text-slate-700">
                API 키
              </label>
              <input
                id="vlm-key"
                type="password"
                className="field mt-1 font-mono text-xs"
                value={vlm.apiKey}
                spellCheck={false}
                autoComplete="off"
                placeholder={vlm.provider === "none" ? "먼저 제공자를 고르세요" : "제공자 콘솔에서 발급한 키"}
                onChange={(event) => updateVlm({ apiKey: event.target.value })}
                disabled={vlm.provider === "none"}
              />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn"
                  onClick={clearVlmKey}
                  disabled={!vlm.apiKey}
                >
                  키 지우기
                </button>
                <span className="text-[10px] text-slate-500">
                  {vlm.provider === "none"
                    ? "지금은 키 없이 브라우저 안 휴리스틱으로만 판정합니다."
                    : vlm.apiKey.trim()
                      ? `${settings.analysisIntervalSec}초마다 ROI 크롭을 보내 캡션을 받고, 그 문장을 의미 임베딩으로 5개 상태와 비교해 판정합니다.`
                      : "키를 넣으면 다음 분석 틱부터 VLM+임베딩을 함께 씁니다."}
                </span>
              </div>
              {vlmError ? (
                <p className="mt-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900">
                  마지막 VLM 호출 오류: {vlmError}
                </p>
              ) : null}
            </div>
            <p className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-slate-600">
              이 앱은 GitHub Pages 정적 사이트라 서버가 없습니다. 그래서 키는 <b>이 브라우저의
              localStorage에만</b> 저장되고, 브라우저에서 제공자 API로 직접 호출합니다. 코드·git에는
              들어가지 않으며, 공용 PC에서는 키를 넣지 마세요.
            </p>
            <p className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-slate-600">
              같은 키로 의미 임베딩도 호출합니다(<span className="font-mono">text-embedding-3-small</span> /{" "}
              <span className="font-mono">text-embedding-004</span>). 상태별 프로토타입 문장 3개(모두 15문장)는
              세션에서 최초 1회만 임베딩해 상태별 평균(센트로이드)으로 메모리에 두고, 그 뒤로는 캡션
              1문장씩만 보냅니다. 임베딩 호출만 실패하면 VLM state_hint로 폴백하고 화면에 그 사실을 적습니다.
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
                <dt>임베딩 모델</dt>
                <dd className="font-mono">{defaultEmbeddingModel("openai")}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>히스테리시스</dt>
                <dd className="font-mono">
                  진입 {HYSTERESIS_SEC.enter}s / 해제 {HYSTERESIS_SEC.exit}s
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>프로토타입 문장</dt>
                <dd className="font-mono">5개(S0~S4) + SMOKE</dd>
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
