import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SPEECH } from "@/lib/config";
import type { SpeechAnnouncer } from "@/lib/speech";
import { useSpeechAnnouncer } from "@/lib/useSpeechAnnouncer";
import type { StateCode } from "@/lib/types";
import { useSessionStore } from "@/store/session";

const PROBS = { S0: 0.1, S1: 0.1, S2: 0.6, S3: 0.1, S4: 0.1 } as Record<StateCode, number>;

function makeFakeAnnouncer() {
  const lines: string[] = [];
  const announcer: SpeechAnnouncer & { lines: string[] } = {
    supported: true,
    lines,
    unlock: () => undefined,
    announce: (text) => lines.push(text),
    cancel: () => undefined,
    dispose: () => undefined,
  };
  return announcer;
}

/** 실시간 판정 한 줄을 store에 밀어 넣는다(화면과 같은 경로). */
function pushState(state: StateCode, potPresent = true) {
  const risk = state === "S3" || state === "S4" ? 92 : 40;
  act(() => {
    useSessionStore.getState().pushLiveLog(
      {
        id: `live-${state}-${Math.random()}`,
        t: 1,
        state,
        stateHint: state,
        risk,
        probs: PROBS,
        confidence: 0.7,
        captionKo: `${state} 관찰 문장`,
        captionEn: `${state} caption`,
        evidence: {
          bubbles: { size: "large", density: "dense" },
          surface: "rolling",
          foamHeight: "mid",
          steam: "plume",
          smoke: { present: false, color: "none" },
          potBottom: "normal",
          spill: { present: false, location: "none" },
        },
        potPresent,
        hold: false,
        captionLatencyMs: null,
        source: "live",
        analyzer: "heuristic",
      },
      { t: 1, state, risk, probs: PROBS, potPresent, hold: false },
      {
        t: 1,
        stateHint: state,
        evidence: {
          bubbles: { size: "large", density: "dense" },
          surface: "rolling",
          foamHeight: "mid",
          steam: "plume",
          smoke: { present: false, color: "none" },
          potBottom: "normal",
          spill: { present: false, location: "none" },
        },
        captionKo: `${state} 관찰 문장`,
        captionEn: `${state} caption`,
        confidence: 0.7,
        potPresent,
      },
    );
  });
}

function setup(options: { mode?: "mock" | "sample" | "file" | "webcam" | "receive"; enabled?: boolean } = {}) {
  const announcer = makeFakeAnnouncer();
  useSessionStore.setState({
    mode: options.mode ?? "webcam",
    speechEnabled: options.enabled ?? true,
    latest: null,
    latestCaption: null,
  });
  const view = renderHook(() => useSpeechAnnouncer(announcer));
  return { announcer, ...view };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  useSessionStore.setState({ speechEnabled: true, latest: null, latestCaption: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("분석 화면 음성 안내", () => {
  it("상태가 바뀌면 잠깐 기다렸다가 그 단계를 한 번 읽는다", () => {
    const { announcer } = setup();

    pushState("S2");
    expect(announcer.lines).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    expect(announcer.lines).toEqual([SPEECH.lines.S2]);
  });

  it("같은 단계가 1초마다 반복돼도 다시 읽지 않는다", () => {
    const { announcer } = setup();

    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    pushState("S2");
    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S2]);
  });

  it("탐색 중 연달아 바뀌면 마지막 단계만 읽는다(연속 발화 방지)", () => {
    const { announcer } = setup();

    pushState("S1");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    pushState("S3");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S3]);
  });

  it("넘침(S3)·탄화(S4)는 최소 간격을 무시하고 바로 읽는다", () => {
    const { announcer } = setup();

    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    pushState("S3");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    pushState("S4");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S2, SPEECH.lines.S3, SPEECH.lines.S4]);
  });

  it("위험에서 안전(S0)으로 내려오면 복귀를 한 마디 한다", () => {
    const { announcer } = setup();

    pushState("S3");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    pushState("S0");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S3, SPEECH.recoveredLine]);
  });

  it("끓던 물이 식어 S2→S1로 내려오는 것은 읽지 않는다", () => {
    const { announcer } = setup();

    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    pushState("S1");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S2]);
  });

  it("음성 안내를 끄면 예약된 문장도 취소된다", () => {
    const { announcer } = setup();

    pushState("S2");
    act(() => {
      useSessionStore.getState().setSpeechEnabled(false);
    });
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs * 2);
    });

    expect(announcer.lines).toEqual([]);
  });

  it("음성 안내가 꺼져 있으면 읽지 않는다", () => {
    const { announcer } = setup({ enabled: false });

    pushState("S3");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([]);
  });

  it("미탐지(냄비 화면 아님)에는 읽지 않는다", () => {
    const { announcer } = setup();

    pushState("S2", false);
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([]);
  });

  it("수신 탭은 받은 알림 쪽이 읽으므로 분석 훅은 건너뛴다", () => {
    const { announcer } = setup({ mode: "receive" });

    pushState("S3");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([]);
  });

  it("모드를 바꾸면 이전 화면의 단계를 잊어 같은 단계도 새로 읽는다", () => {
    const { announcer } = setup();

    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });
    act(() => {
      useSessionStore.getState().setMode("mock");
    });
    pushState("S2");
    act(() => {
      vi.advanceTimersByTime(SPEECH.settleMs);
    });

    expect(announcer.lines).toEqual([SPEECH.lines.S2, SPEECH.lines.S2]);
  });
});
