"use client";

// 원격 알림 송신부. 분석 화면(모의·샘플·파일·웹캠)에서 지금 판정 단계가 직전에 보낸 단계와
// 달라지면 ntfy.sh로 한 건을 보낸다. 화면 어디에도 보내기 버튼이 없어도 동작해야 하므로
// page.tsx가 이 훅을 한 번 마운트한다.
//
// 세션 리셋(모드 전환·리셋·뒤로 탐색으로 판정이 비워짐)에서는 lastSent를 비워,
// 다시 같은 단계가 와도 새 변경으로 보게 한다.

import { useEffect, useRef } from "react";

import { ntfyRemoteAlert, type RemoteAlertAdapter } from "@/lib/adapters/remoteAlert";
import {
  buildAlertMessage,
  buildTestMessage,
  isValidRoomCode,
  normalizeRoomCode,
  shouldSendAlert,
} from "@/lib/remoteAlert";
import type { RemoteSendStatus, StateCode } from "@/lib/types";
import { isNoPot } from "@/lib/potState";
import { useSessionStore } from "@/store/session";

type SetStatus = (status: RemoteSendStatus) => void;

/** 한 건을 보내고 결과를 store에 남긴다. 실패해도 화면 흐름은 막지 않는다. */
export async function sendRemoteAlert(
  adapter: RemoteAlertAdapter,
  room: string,
  message: string,
  setStatus: SetStatus,
): Promise<boolean> {
  setStatus({ kind: "sending", at: Date.now(), message: null });
  try {
    await adapter.send(room, message);
    setStatus({ kind: "ok", at: Date.now(), message: null });
    return true;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "알림을 보내지 못했습니다";
    setStatus({ kind: "error", at: Date.now(), message: reason });
    return false;
  }
}

/** 설정 패널의 `테스트 알림 보내기`. 방 코드가 없으면 보내지 않고 이유를 남긴다. */
export async function sendTestAlert(
  adapter: RemoteAlertAdapter,
  rawRoom: string,
  setStatus: SetStatus,
): Promise<boolean> {
  const room = normalizeRoomCode(rawRoom);
  if (!isValidRoomCode(room)) {
    setStatus({ kind: "error", at: Date.now(), message: "방 코드를 먼저 만들어 주세요" });
    return false;
  }
  return sendRemoteAlert(adapter, room, buildTestMessage(Date.now()), setStatus);
}

export function useRemoteAlertSender(adapter: RemoteAlertAdapter = ntfyRemoteAlert): void {
  const remote = useSessionStore((state) => state.remote);
  const mode = useSessionStore((state) => state.mode);
  const latest = useSessionStore((state) => state.latest);
  const caption = useSessionStore((state) => state.latestCaption);
  const liveSource = useSessionStore((state) => state.liveSource);
  const sampleLive = useSessionStore((state) => state.sampleLive);
  const setStatus = useSessionStore((state) => state.setRemoteStatus);

  const lastSent = useRef<StateCode | null>(null);
  const lastMode = useRef(mode);

  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    lastSent.current = null;
  }, [mode]);

  useEffect(() => {
    if (!latest) {
      // 판정이 비워졌다(모드 전환·세션 리셋·뒤로 탐색). 다음 단계는 새 변경으로 본다.
      lastSent.current = null;
      return;
    }
    if (mode === "receive") return;
    // 미탐지(냄비 화면 아님)에는 5단계 판정이 없으므로 알림을 보내지 않고,
    // 직전 단계도 잊어 냄비가 다시 잡혔을 때 같은 단계라도 새 변경으로 보게 한다.
    if (isNoPot(latest)) {
      lastSent.current = null;
      return;
    }
    if (!remote.enabled) return;

    const room = normalizeRoomCode(remote.room);
    if (!isValidRoomCode(room)) return;
    if (!shouldSendAlert(lastSent.current, latest.state, remote.level)) return;

    // 같은 단계에서 1초마다 다시 렌더돼도 한 번만 보내도록, 응답을 기다리기 전에 기록한다.
    lastSent.current = latest.state;

    const message = buildAlertMessage({
      state: latest.state,
      risk: latest.risk,
      captionKo: caption?.captionKo ?? "",
      sentAt: Date.now(),
      mode,
      // 모의 세션·샘플 타임라인은 판정 자체가 모의 데이터라 판정 출처를 보내지 않는다(모드로 밝힌다).
      judgeSource: mode === "mock" || (mode === "sample" && !sampleLive) ? null : liveSource,
    });
    void sendRemoteAlert(adapter, room, message, setStatus);
  }, [adapter, caption, latest, liveSource, mode, remote, sampleLive, setStatus]);
}
