"use client";

// 분석 화면 위에 늘 떠 있는 컴팩트 원격 알림 바(2026-11-29 사용자 요청).
// 시연 중 설정 패널을 열지 않아도 방 코드를 만들고, 켜고 끄고, 수신 링크를 복사할 수 있다.
// 웹캠(실전) 모드에서 특히 쓰라고 만들었지만 모든 분석 모드에서 같은 자리에 보인다.

import { useState } from "react";

import {
  copyToClipboard,
  currentAppUrl,
  formatClockOfDay,
  remoteReceiveUrl,
} from "@/lib/remoteAlert";
import { useSessionStore } from "@/store/session";

type CopyState = "idle" | "ok" | "fail";

export function RemoteAlertBar() {
  const mode = useSessionStore((state) => state.mode);
  const remote = useSessionStore((state) => state.remote);
  const status = useSessionStore((state) => state.remoteStatus);
  const updateRemote = useSessionStore((state) => state.updateRemote);
  const newRemoteRoom = useSessionStore((state) => state.newRemoteRoom);
  const setMode = useSessionStore((state) => state.setMode);
  const setReceiveRoom = useSessionStore((state) => state.setReceiveRoom);
  const [copied, setCopied] = useState<CopyState>("idle");

  if (mode === "receive") return null;

  const hasRoom = remote.room !== "";
  const link = hasRoom ? remoteReceiveUrl(remote.room, currentAppUrl()) : "";

  const toggle = () => {
    if (remote.enabled) {
      updateRemote({ enabled: false });
      return;
    }
    // 켜면서 방 코드가 없으면 바로 하나 만든다(시연 중 한 번에 끝나도록).
    if (!hasRoom) newRemoteRoom();
    useSessionStore.getState().updateRemote({ enabled: true });
  };

  const copyLink = async () => {
    if (!hasRoom) return;
    setCopied((await copyToClipboard(link)) ? "ok" : "fail");
  };

  const openReceiver = () => {
    if (hasRoom) setReceiveRoom(remote.room);
    setMode("receive");
  };

  const statusText =
    status.kind === "sending"
      ? "보내는 중…"
      : status.kind === "ok" && status.at
        ? `마지막 전송 ${formatClockOfDay(status.at)}`
        : status.kind === "error"
          ? `전송 실패 · ${status.message ?? "이유 없음"}`
          : "단계가 바뀌면 자동으로 보냅니다";

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 bg-white px-4 py-1.5 text-[11px] text-slate-600">
      <span className="font-semibold text-slate-800">📡 원격 알림</span>
      <span
        className={`rounded px-1.5 py-0.5 font-semibold ${
          remote.enabled
            ? "bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300"
            : "bg-slate-100 text-slate-600 ring-1 ring-slate-300"
        }`}
      >
        {remote.enabled ? "켜짐" : "꺼짐"}
      </span>
      <span className="font-mono text-[11px] text-slate-700">
        {hasRoom ? remote.room : "방 코드 없음"}
      </span>

      <div className="flex flex-wrap items-center gap-1">
        {hasRoom ? null : (
          <button type="button" className="btn btn-xs" onClick={newRemoteRoom}>
            방 코드 만들기
          </button>
        )}
        <button
          type="button"
          className="btn btn-xs"
          onClick={toggle}
          aria-pressed={remote.enabled}
        >
          {remote.enabled ? "끄기" : "켜기"}
        </button>
        {hasRoom ? (
          <>
            <button type="button" className="btn btn-xs" onClick={copyLink}>
              {copied === "ok" ? "복사됨" : "수신 링크 복사"}
            </button>
            <button type="button" className="btn btn-xs" onClick={openReceiver}>
              수신 화면
            </button>
          </>
        ) : null}
      </div>

      <span
        aria-live="polite"
        className={`ml-auto ${status.kind === "error" ? "text-red-700" : "text-slate-500"}`}
      >
        {statusText}
      </span>

      {copied === "fail" ? (
        <span className="w-full text-[10px] text-amber-800">
          브라우저가 복사를 막았습니다. 수신 링크: <span className="font-mono">{link}</span>
        </span>
      ) : null}
    </div>
  );
}
