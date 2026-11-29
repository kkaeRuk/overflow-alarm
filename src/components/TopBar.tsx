"use client";

import { APP, SPEECH } from "@/lib/config";
import { sharedSpeechAnnouncer } from "@/lib/speech";
import { useSessionStore } from "@/store/session";

import { ModeSwitch } from "./ModeSwitch";
import { StateBadge } from "./StateBadge";
import { StateIcon } from "./StateIcon";

export function TopBar() {
  const setSettingsOpen = useSessionStore((s) => s.setSettingsOpen);
  const mode = useSessionStore((s) => s.mode);
  const speechEnabled = useSessionStore((s) => s.speechEnabled);
  const setSpeechEnabled = useSessionStore((s) => s.setSpeechEnabled);

  // 토글은 어느 탭에서든(수신 탭 포함) 보인다. 켜는 클릭 안에서 바로 한 마디 읽어
  // iOS Safari의 오디오 잠금도 함께 풀고, 소리가 나는지 그 자리에서 확인할 수 있게 한다.
  const toggleSpeech = () => {
    const voice = sharedSpeechAnnouncer();
    const next = !speechEnabled;
    setSpeechEnabled(next);
    if (next) voice.announce(SPEECH.enabledLine);
    else voice.cancel();
  };

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-4 py-2.5">
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-2xl leading-none">
          🍳
        </span>
        <div className="leading-tight">
          <h1 className="text-lg font-bold tracking-tight">{APP.title}</h1>
          <p className="text-[11px] text-slate-500">{APP.subtitle}</p>
        </div>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <ModeSwitch />
        {mode === "receive" ? null : <StateBadge compact />}
        <button
          type="button"
          className="btn"
          onClick={toggleSpeech}
          aria-pressed={speechEnabled}
          aria-label={speechEnabled ? "음성 안내 끄기" : "음성 안내 켜기"}
        >
          <span aria-hidden>{speechEnabled ? "🔊" : "🔇"}</span>
          음성 {speechEnabled ? "켜짐" : "꺼짐"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => setSettingsOpen(true)}
          aria-label="설정 열기"
        >
          <StateIcon name="gear" className="h-4 w-4" />
          설정
        </button>
      </div>
    </header>
  );
}
