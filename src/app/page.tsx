"use client";

import { useEffect } from "react";

import { AlertBanner } from "@/components/AlertBanner";
import { CaptionLog } from "@/components/CaptionLog";
import { RemoteAlertBar } from "@/components/RemoteAlertBar";
import { RemoteReceiver } from "@/components/RemoteReceiver";
import { RiskChart } from "@/components/RiskChart";
import { SettingsPanel } from "@/components/SettingsPanel";
import { StateBadge } from "@/components/StateBadge";
import { TopBar } from "@/components/TopBar";
import { VideoCanvas } from "@/components/VideoCanvas";
import { MOCK_SESSION } from "@/lib/config";
import { normalizeRoomCode } from "@/lib/remoteAlert";
import { useRemoteAlertSender } from "@/lib/useRemoteAlertSender";
import { useSpeechAnnouncer } from "@/lib/useSpeechAnnouncer";
import { useSessionStore } from "@/store/session";

export default function Home() {
  const mockRate = useSessionStore((s) => s.mockRate);
  const mode = useSessionStore((s) => s.mode);

  // 저장된 VLM 설정(키 포함)은 브라우저에만 있으므로, 하이드레이션이 끝난 뒤 한 번 읽어 온다.
  useEffect(() => {
    useSessionStore.getState().hydrateVlm();
    useSessionStore.getState().hydrateRemote();
    useSessionStore.getState().hydrateSpeech();
  }, []);

  // 수신 링크(`?receive=<방 코드>`, 예: 다른 폰에서 문자로 받은 링크)로 들어오면
  // 수신 탭을 바로 열고 방 코드를 채운다.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("receive")) return;
    const code = normalizeRoomCode(params.get("receive") ?? "");
    if (code) useSessionStore.getState().setReceiveRoom(code);
    useSessionStore.getState().setMode("receive");
  }, []);

  // 분석 화면 어느 모드에서든 판정 단계가 바뀌면 원격 알림을 보낸다.
  useRemoteAlertSender();

  // 같은 순간에 한국어 음성으로도 알려 준다(수신 탭은 RemoteReceiver가 직접 읽는다).
  useSpeechAnnouncer();

  // 모의 세션 재생: 1초당 한 줄씩 store에 밀어 넣는다(로그·차트 동시 갱신).
  // 배속이 2x면 타이머 간격을 절반으로 줄여 모의 시계와 영상이 함께 빨라진다.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const store = useSessionStore.getState();
      if (store.mode !== "mock" || !store.mockPlaying) return;
      store.recordMockTick();
    }, Math.round(MOCK_SESSION.tickMs / mockRate));

    return () => window.clearInterval(timer);
  }, [mockRate]);

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50">
      <TopBar />
      <RemoteAlertBar />
      <AlertBanner />

      {mode === "receive" ? (
        <main className="flex-1 p-3">
          <RemoteReceiver />
        </main>
      ) : (
        <main className="grid flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[3fr_2fr] lg:items-start">
          <div className="flex min-w-0 flex-col gap-3">
            <VideoCanvas />
          </div>

          <aside className="flex min-w-0 flex-col gap-3">
            <StateBadge />
            <RiskChart />
            <CaptionLog />
          </aside>
        </main>
      )}

      <footer className="border-t border-slate-200 bg-white px-4 py-2 text-[10px] text-slate-400">
        DGIST 컴퓨터비전 기말발표 데모 · 웹캠·파일·샘플(실시간)은 설정한 분석 주기(기본 3초)마다 실시간 분석(VLM 캡션 +
        의미 임베딩, 키가 없을 때만 휴리스틱) · 모의 세션과 샘플 타임라인 데모는 모의 데이터 · 원격
        알림은 ntfy.sh 공개 릴레이 · 실제 측정 수치는 아직 표기하지 않습니다(측정 예정).
      </footer>

      <SettingsPanel />
    </div>
  );
}
