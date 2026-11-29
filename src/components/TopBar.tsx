"use client";

import { APP } from "@/lib/config";
import { useSessionStore } from "@/store/session";

import { ModeSwitch } from "./ModeSwitch";
import { StateBadge } from "./StateBadge";
import { StateIcon } from "./StateIcon";

export function TopBar() {
  const setSettingsOpen = useSessionStore((s) => s.setSettingsOpen);
  const mode = useSessionStore((s) => s.mode);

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
