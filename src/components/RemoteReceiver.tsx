"use client";

// `수신` 탭. 다른 폰(공기계)이 ntfy.sh로 보낸 단계 변경 알림을 실시간으로 받아 화면에 띄운다.
//   - `알림 수신 시작` 클릭 안에서 Web Audio를 열어 둔다(iOS Safari는 클릭 없이는 소리를 못 낸다).
//   - EventSource('https://ntfy.sh/<방>/sse') 구독 → 도착 즉시 단계 배지·위험도· 캡션·경고 띠.
//   - 단계가 바뀐 알림에는 그 순간 화면의 작은 캡처(썸네일)가 함께 온다(옛 알림에는 없다).
//   - S2 이상이면 짧은 경고음(음소거 가능).
//   - `음성 안내`가 켜져 있으면 받은 알림의 단계가 바뀔 때 한국어로도 읽는다
//     (경고음이 먼저 울리고 `SPEECH.beepGapMs` 뒤에 말한다).
//   - 아래쪽에 ntfy 앱으로 같은 방을 구독하면 화면이 꺼져 있어도 푸시를 받는다는 안내.

import { useCallback, useEffect, useRef, useState } from "react";

import { createAlertSound, type AlertSound } from "@/lib/alertSound";
import {
  ntfyRemoteAlert,
  type RemoteAlertAdapter,
  type RemoteSubscription,
} from "@/lib/adapters/remoteAlert";
import { REMOTE, SPEECH, STATES, STATE_ALERTS } from "@/lib/config";
import {
  JUDGE_SOURCE_LABELS,
  copyToClipboard,
  currentAppUrl,
  formatClockOfDay,
  isValidRoomCode,
  judgeSourceLabel,
  normalizeRoomCode,
  parseNtfyMessage,
  remoteReceiveUrl,
  type AlertJudgeSource,
  type ReceivedAlert,
} from "@/lib/remoteAlert";
import {
  sharedSpeechAnnouncer,
  speechLineFor,
  type SpeechAnnouncer,
} from "@/lib/speech";
import type { StateCode } from "@/lib/types";
import { useSessionStore } from "@/store/session";

import { StateIcon } from "./StateIcon";

type Connection = "idle" | "connecting" | "live" | "error";

const CONNECTION_TEXT: Record<Connection, string> = {
  idle: "연결 안 됨",
  connecting: "연결 중…",
  live: "수신 중",
  error: "연결 끊김",
};

/** 받은 알림의 판정 출처 배지 색(앱의 실시간 출처 배지와 같은 계열). */
const JUDGE_SOURCE_CLASS: Record<AlertJudgeSource, string> = {
  "vlm+embedding": "bg-indigo-100 text-indigo-900 ring-1 ring-indigo-300",
  vlm: "bg-violet-100 text-violet-900 ring-1 ring-violet-300",
  heuristic: "bg-slate-200 text-slate-700 ring-1 ring-slate-300",
};

function AlertRow({ alert }: { alert: ReceivedAlert }) {
  const meta = alert.state ? STATES[alert.state] : null;
  return (
    <li className="flex items-start gap-2 border-b border-slate-100 px-3 py-1.5 last:border-b-0">
      <span className="w-14 shrink-0 font-mono text-[10px] text-slate-500">
        {formatClockOfDay(alert.receivedAt)}
      </span>
      <span className="shrink-0">
        {meta ? (
          <span
            className={`inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-semibold ${meta.chipClass}`}
          >
            <StateIcon name={meta.icon} className="h-3 w-3" />
            {alert.state}
          </span>
        ) : (
          <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-300">
            {alert.kind === "test" ? "테스트" : "메시지"}
          </span>
        )}
      </span>
      {alert.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL 썸네일이라 next/image 최적화 대상이 아니다.
        <img
          src={alert.imageUrl}
          alt={`${alert.state ?? "알림"} 시점 캡처`}
          className="h-9 w-16 shrink-0 rounded border border-slate-200 object-cover"
        />
      ) : null}
      <span className="min-w-0 flex-1 text-[11px] leading-snug text-slate-700">
        {alert.judgeSource ? `${judgeSourceLabel(alert.judgeSource)} · ` : ""}
        {alert.risk !== null ? `위험도 ${alert.risk} · ` : ""}
        {alert.captionKo || alert.labelKo}
      </span>
    </li>
  );
}

export function RemoteReceiver({
  adapter = ntfyRemoteAlert,
  announcer,
}: {
  adapter?: RemoteAlertAdapter;
  /** 테스트에서 가짜 음성 안내기를 넣는다. 기본은 앱 공용 발화기. */
  announcer?: SpeechAnnouncer;
}) {
  const room = useSessionStore((state) => state.receiveRoom);
  const setReceiveRoom = useSessionStore((state) => state.setReceiveRoom);
  const speechEnabled = useSessionStore((state) => state.speechEnabled);

  const [connection, setConnection] = useState<Connection>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [alerts, setAlerts] = useState<ReceivedAlert[]>([]);
  const [latest, setLatest] = useState<ReceivedAlert | null>(null);
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");

  const subscription = useRef<RemoteSubscription | null>(null);
  const sound = useRef<AlertSound | null>(null);
  const mutedRef = useRef(muted);
  const speechRef = useRef<SpeechAnnouncer | null>(announcer ?? null);
  if (speechRef.current === null) speechRef.current = sharedSpeechAnnouncer();
  const speechEnabledRef = useRef(speechEnabled);
  // 마지막으로 읽은 단계. 같은 단계가 반복되거나 TEST 메시지에는 말하지 않는다.
  const spokenState = useRef<StateCode | null>(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    speechEnabledRef.current = speechEnabled;
    if (!speechEnabled) speechRef.current?.cancel();
  }, [speechEnabled]);

  const stop = useCallback(() => {
    subscription.current?.close();
    subscription.current = null;
    setConnection("idle");
  }, []);

  const start = useCallback(() => {
    const code = normalizeRoomCode(room);
    if (!isValidRoomCode(code)) {
      setErrorText("방 코드를 입력해 주세요. 송신 화면의 `수신 링크 복사`에 들어 있는 코드와 같아야 합니다.");
      setConnection("error");
      return;
    }
    setReceiveRoom(code);
    setErrorText(null);

    // 사용자 클릭 안에서 오디오를 열어 둔다(iOS Safari 자동재생 정책).
    // 음성 안내도 같은 클릭으로 잠금을 풀어야 이후 알림을 읽을 수 있다.
    sound.current ??= createAlertSound();
    void sound.current?.unlock();
    if (speechEnabledRef.current) speechRef.current?.unlock();

    subscription.current?.close();
    setConnection("connecting");
    subscription.current = adapter.subscribe(code, {
      onOpen: () => {
        setConnection("live");
        setErrorText(null);
      },
      onMessage: (message) => {
        const parsed = parseNtfyMessage(message);
        if (!parsed) return;
        setConnection("live");
        setLatest(parsed);
        setAlerts((previous) => [parsed, ...previous].slice(0, REMOTE.maxLog));
        const beep =
          !mutedRef.current &&
          parsed.state !== null &&
          REMOTE.beepStates.includes(parsed.state);
        if (beep && parsed.state) sound.current?.beep(parsed.state);

        // 음성 안내: 같은 단계가 반복돼도 다시 읽지 않고, 단계가 바뀔 때만 한 번 읽는다.
        // 음소거는 경고음과 음성 안내를 함께 끈다.
        if (parsed.state) {
          const line = speechLineFor(spokenState.current, parsed.state);
          spokenState.current = parsed.state;
          if (line && speechEnabledRef.current && !mutedRef.current) {
            speechRef.current?.announce(line, { delayMs: beep ? SPEECH.beepGapMs : 0 });
          }
        }
      },
      onError: (detail) => {
        setConnection(detail.closed ? "error" : "connecting");
        if (detail.closed) {
          setErrorText("수신이 끊겼습니다. `알림 수신 시작`을 다시 눌러 주세요.");
        }
      },
    });
  }, [adapter, room, setReceiveRoom]);

  // 화면을 떠날 때 스트림과 오디오를 정리한다.
  useEffect(
    () => () => {
      subscription.current?.close();
      subscription.current = null;
      sound.current?.close();
      sound.current = null;
    },
    [],
  );

  const subscribeUrl = room ? `${REMOTE.baseUrl}/${encodeURIComponent(room)}` : "";
  const pageLink = room ? remoteReceiveUrl(room, currentAppUrl()) : "";

  const copyPageLink = async () => {
    if (!pageLink) return;
    setCopied((await copyToClipboard(pageLink)) ? "ok" : "fail");
  };

  const meta = latest?.state ? STATES[latest.state] : null;
  const warning = latest?.state ? STATE_ALERTS[latest.state] : undefined;

  return (
    <section className="card flex flex-col gap-3 p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-slate-900">원격 알림 수신</h2>
        <span
          aria-live="polite"
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            connection === "live"
              ? "bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300"
              : connection === "error"
                ? "bg-red-50 text-red-800 ring-1 ring-red-300"
                : "bg-slate-100 text-slate-700 ring-1 ring-slate-300"
          }`}
        >
          {CONNECTION_TEXT[connection]}
        </span>
        <button
          type="button"
          className="btn btn-xs ml-auto"
          onClick={() => setMuted((value) => !value)}
          aria-pressed={muted}
        >
          {muted ? "🔇 음소거됨" : "🔔 소리 켜짐"}
        </button>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="receive-room" className="text-xs font-semibold text-slate-700">
            방 코드
          </label>
          <input
            id="receive-room"
            type="text"
            className="field mt-1 font-mono text-xs"
            value={room}
            placeholder="예: pot-alarm-a3k9x2"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setReceiveRoom(event.target.value)}
          />
        </div>
        <button type="button" className="btn btn-primary" onClick={start}>
          알림 수신 시작
        </button>
        <button type="button" className="btn" onClick={stop} disabled={connection === "idle"}>
          연결 끊기
        </button>
      </div>

      {errorText ? (
        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] leading-snug text-amber-900">
          {errorText}
        </p>
      ) : null}

      {latest ? (
        <div className="space-y-2">
          {warning ? (
            <div
              role="alert"
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${
                latest.state === "S4"
                  ? "border-stone-900 bg-stone-900 text-stone-50"
                  : "border-red-600 bg-red-600 text-white"
              }`}
            >
              <StateIcon name={meta?.icon ?? "alert"} className="mt-0.5 h-5 w-5 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">{warning.title}</p>
                <p className="mt-0.5 text-[11px] leading-snug opacity-90">{warning.detail}</p>
              </div>
            </div>
          ) : null}

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">              {meta && latest.state ? (
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-bold ${meta.chipClass}`}
                >
                  <StateIcon name={meta.icon} className="h-4 w-4" />
                  {latest.state} · {meta.labelKo}
                </span>
              ) : (
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs font-bold text-slate-800">
                  {latest.labelKo}
                </span>
              )}
              {latest.risk !== null ? (
                <span className="font-semibold text-slate-800">위험도 {latest.risk}</span>
              ) : null}
              {latest.judgeSource ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${JUDGE_SOURCE_CLASS[latest.judgeSource]}`}
                  title="보낸 화면의 판정 경로"
                >
                  판정 출처 · {JUDGE_SOURCE_LABELS[latest.judgeSource]}
                </span>
              ) : null}
              <span className="ml-auto font-mono text-[10px] text-slate-500">
                {formatClockOfDay(latest.sentAt)}
                {latest.source ? ` · ${latest.source}` : ""}
              </span>
            </div>
            <p className="mt-1.5 text-[12px] leading-snug text-slate-800">{latest.captionKo}</p>
            {latest.imageUrl ? (
              <figure className="mt-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL 썸네일이라 next/image 최적화 대상이 아니다. */}
                <img
                  src={latest.imageUrl}
                  alt={`${latest.state ?? "알림"} 시점 캡처`}
                  className="w-full max-w-[240px] rounded-md border border-slate-200"
                />
                <figcaption className="mt-0.5 text-[10px] text-slate-500">
                  단계가 바뀐 순간 보낸 화면(작은 썸네일) · 영상은 보내지 않습니다
                </figcaption>
              </figure>
            ) : null}
            {meta ? (
              <p className="mt-1 text-[10px] text-slate-500">지금 할 일 · {meta.actionKo}</p>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-[11px] text-slate-500">
          아직 받은 알림이 없습니다. 방 코드를 넣고 `알림 수신 시작`을 누른 뒤, 송신 쪽에서
          `테스트 알림 보내기`나 모의 세션을 돌려 보세요.
        </p>
      )}

      <div>
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
          수신 기록 · 최근 {alerts.length}건
        </h3>
        {alerts.length ? (
          <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {alerts.map((alert) => (
              <AlertRow key={alert.id} alert={alert} />
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[11px] text-slate-400">받은 순서대로 여기에 쌓입니다.</p>
        )}
      </div>

      <footer className="space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[10px] leading-snug text-slate-600">
        <p>
          ntfy 앱(Android·iOS)을 설치해 같은 방 코드를 구독하면 화면이 꺼져 있어도 푸시 알림을
          받습니다.
        </p>
        {subscribeUrl ? (
          <p>
            구독 주소:{" "}
            <a
              className="font-mono text-blue-700 underline"
              href={subscribeUrl}
              target="_blank"
              rel="noreferrer"
            >
              {subscribeUrl}
            </a>
          </p>
        ) : null}
        {pageLink ? (
          <p className="flex flex-wrap items-center gap-1">
            이 수신 화면 링크: <span className="break-all font-mono">{pageLink}</span>
            <button type="button" className="btn btn-xs" onClick={copyPageLink}>
              {copied === "ok" ? "복사됨" : "복사"}
            </button>
            {copied === "fail" ? <span className="text-amber-800">복사가 막혔습니다</span> : null}
          </p>
        ) : null}
        <p className="text-slate-500">
          알림 본문은 머리줄(단계·위험도·시각·모드·판정 출처)과 캡션 문장이고, 단계가 바뀔 때만 그
          순간 화면의 작은 캡처(240px 썸네일)를 한 줄로 붙입니다. 영상은 보내지 않습니다(ntfy 본문 4KB 한도
          때문에 썸네일도 2~3KB로 줄입니다). 방 코드는 아는 사람이 구독할 수 있으니 시연 뒤에는 새 코드로
          바꾸세요.
        </p>
      </footer>
    </section>
  );
}
