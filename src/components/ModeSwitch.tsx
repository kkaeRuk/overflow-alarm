"use client";

import { MODE_LABELS } from "@/lib/config";
import { useSessionStore } from "@/store/session";

export function ModeSwitch() {
  const mode = useSessionStore((s) => s.mode);
  const setMode = useSessionStore((s) => s.setMode);

  return (
    <div
      role="group"
      aria-label="입력 모드"
      className="flex items-center gap-0.5 rounded-lg border border-slate-300 bg-slate-100 p-0.5"
    >
      {MODE_LABELS.map((item) => (
        <button
          key={item.id}
          type="button"
          className="seg-btn"
          aria-pressed={mode === item.id}
          onClick={() => setMode(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
