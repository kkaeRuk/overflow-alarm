"use client";

import { useEffect } from "react";

import { AlertBanner } from "@/components/AlertBanner";
import { CaptionLog } from "@/components/CaptionLog";
import { RiskChart } from "@/components/RiskChart";
import { SettingsPanel } from "@/components/SettingsPanel";
import { StateBadge } from "@/components/StateBadge";
import { TopBar } from "@/components/TopBar";
import { VideoCanvas } from "@/components/VideoCanvas";
import { MOCK_SESSION } from "@/lib/config";
import { useSessionStore } from "@/store/session";

export default function Home() {
  // 모의 세션 재생: 1초마다 store에 한 줄씩 밀어 넣는다(로그·차트 동시 갱신).
  useEffect(() => {
    const timer = window.setInterval(() => {
      const store = useSessionStore.getState();
      if (store.mode !== "mock" || !store.mockPlaying) return;
      store.recordMockTick();
    }, MOCK_SESSION.tickMs);

    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50">
      <TopBar />
      <AlertBanner />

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

      <footer className="border-t border-slate-200 bg-white px-4 py-2 text-[10px] text-slate-400">
        DGIST 컴퓨터비전 기말발표 데모 · 1~2단계(화면 골격·영상 입력) · 실제 측정 수치는 아직 표기하지
        않습니다(측정 예정).
      </footer>

      <SettingsPanel />
    </div>
  );
}
