"use client";

// 분석 화면(모의·샘플·파일·웹캠)의 판정 단계가 실제로 바뀔 때 한국어 음성 안내를 읽는다.
// page.tsx가 한 번 마운트한다.
//
// - 같은 단계가 1초마다 반복돼도 다시 읽지 않는다(직전 단계 기억).
// - 탐색 바를 끄는 동안에는 상태가 연달아 바뀌므로, 마지막 변경 뒤 `SPEECH.settleMs`만큼
//   조용해졌을 때 한 번만 읽는다(예약을 매번 새로 잡아 이전 예약은 버린다).
// - S3·S4(넘침·탄화)는 최소 간격을 무시하고 바로 읽는다.
// - `수신` 탭은 RemoteReceiver가 받은 메시지로 직접 읽으므로 여기서는 건너뛴다.

import { useEffect, useRef } from "react";

import { SPEECH } from "@/lib/config";
import { isNoPot } from "@/lib/potState";
import {
  isUrgentState,
  sharedSpeechAnnouncer,
  shouldAnnounce,
  speechLineFor,
  type SpeechAnnouncer,
  type SpeechDisplayState,
} from "@/lib/speech";
import { useSessionStore } from "@/store/session";

export function useSpeechAnnouncer(announcer?: SpeechAnnouncer): void {
  const enabled = useSessionStore((state) => state.speechEnabled);
  const mode = useSessionStore((state) => state.mode);
  const latest = useSessionStore((state) => state.latest);

  const voiceRef = useRef<SpeechAnnouncer | null>(announcer ?? null);
  if (voiceRef.current === null) voiceRef.current = sharedSpeechAnnouncer();

  const lastState = useRef<SpeechDisplayState | null>(null);
  const lastSpokeAt = useRef<number | null>(null);
  const lastMode = useRef(mode);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPending = () => {
    if (pending.current !== null) {
      clearTimeout(pending.current);
      pending.current = null;
    }
  };

  // 화면을 떠나면 예약된 문장을 버린다(다른 화면에서 말할 수 있게).
  useEffect(
    () => () => {
      clearPending();
      voiceRef.current?.dispose();
    },
    [],
  );

  // 모드가 바뀌면 이전 화면의 단계를 잊고 말하던 문장도 끊는다.
  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    lastState.current = null;
    lastSpokeAt.current = null;
    clearPending();
    voiceRef.current?.cancel();
  }, [mode]);

  useEffect(() => {
    const voice = voiceRef.current;
    if (!voice) return;

    if (!enabled) {
      clearPending();
      voice.cancel();
      return;
    }
    if (mode === "receive") return;

    const next: SpeechDisplayState | null = latest
      ? isNoPot(latest)
        ? "NONE"
        : latest.state
      : null;
    const previous = lastState.current;
    if (next === previous) return;
    lastState.current = next;

    // 상태가 바뀌면 앞서 예약해 둔 문장은 지금 상태와 어긋나므로 버린다.
    clearPending();

    const line = speechLineFor(previous, next);
    if (!line) return;

    const now = Date.now();
    const announceAnyway = isUrgentState(next) || line === SPEECH.recoveredLine;
    if (!announceAnyway && !shouldAnnounce(now, lastSpokeAt.current)) return;

    // 예약 시점을 기준으로 잡아, 연달아 바뀌는 동안 같은 문장이 여러 번 예약되지 않게 한다.
    lastSpokeAt.current = now + SPEECH.settleMs;
    pending.current = setTimeout(() => {
      pending.current = null;
      voice.announce(line);
    }, SPEECH.settleMs);
  }, [enabled, latest, mode]);
}
