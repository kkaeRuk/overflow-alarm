import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { createMockRemoteAlertAdapter } from "@/lib/adapters/remoteAlert";
import type { LiveSource, StateCode } from "@/lib/types";
import { useRemoteAlertSender } from "@/lib/useRemoteAlertSender";
import { useSessionStore } from "@/store/session";

const PROBS = { S0: 0.05, S1: 0.1, S2: 0.7, S3: 0.1, S4: 0.05 } as Record<StateCode, number>;

/** 알림에 붙는 가짜 썸네일(data URL). 테스트는 실제 canvas를 쓰지 않는다. */
const THUMBNAIL = "data:image/webp;base64,UklGRlN0YXRpYw==";

/** 실시간(웹캠·파일) 로그 한 줄을 store에 밀어 넣는다. 화면과 같은 경로로 판정이 들어간다. */
function pushState(
  state: StateCode,
  risk = 70,
  potPresent = true,
  analyzer: LiveSource = "heuristic",
) {
  const t = 1;
  act(() => {
    useSessionStore.getState().pushLiveLog(
      {
        id: `live-${state}-${Math.random()}`,
        t,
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
        analyzer,
      },
      { t, state, risk, probs: PROBS, potPresent, hold: false },
      {
        t,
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

function setup(options: {
  enabled?: boolean;
  level?: "all" | "high";
  room?: string;
  /** 화면에 있던 ROI 크롭(data URL). 있으면 단계 변화 알림에 썸네일이 붙는다. */
  roiPreview?: string | null;
  /** 썸네일 생성기. 기본은 항상 정해진 이미지를 돌려주는 가짜. */
  makeThumbnail?: (source: string, maxChars: number) => Promise<string | null>;
} = {}) {
  const adapter = createMockRemoteAlertAdapter();
  useSessionStore.setState({
    mode: "webcam",
    latest: null,
    latestCaption: null,
    roiPreview: options.roiPreview ?? null,
    remote: {
      enabled: options.enabled ?? true,
      room: options.room ?? "pot-alarm-test",
      level: options.level ?? "all",
    },
    remoteStatus: { kind: "idle", at: null, message: null },
  });
  const makeThumbnail = options.makeThumbnail ?? (async () => THUMBNAIL);
  renderHook(() => useRemoteAlertSender(adapter, makeThumbnail));
  return adapter;
}

beforeEach(() => {
  window.localStorage.clear();
  useSessionStore.setState({
    latest: null,
    latestCaption: null,
    roiPreview: null,
    logs: [],
    remoteStatus: { kind: "idle", at: null, message: null },
  });
});

describe("원격 알림 송신", () => {
  it("판정 단계가 바뀌면 방으로 한 건 보낸다", async () => {
    const adapter = setup();
    pushState("S2", 64);

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].room).toBe("pot-alarm-test");
    expect(adapter.sent[0].message).toContain("[S2] 팔팔 끓음");
    expect(adapter.sent[0].message).toContain("위험도 64");
    expect(adapter.sent[0].message).toContain("S2 관찰 문장");
    expect(useSessionStore.getState().remoteStatus.kind).toBe("ok");
  });

  it("같은 단계가 반복되면 다시 보내지 않는다", async () => {
    const adapter = setup();
    pushState("S2");
    await waitFor(() => expect(adapter.sent).toHaveLength(1));

    pushState("S2", 66);
    pushState("S2", 70);
    expect(adapter.sent).toHaveLength(1);

    pushState("S3", 90);
    await waitFor(() => expect(adapter.sent).toHaveLength(2));
    expect(adapter.sent[1].message).toContain("[S3]");
  });

  it("세션이 리셋돼 판정이 비면 직전 단계를 잊는다(같은 단계도 새 변경으로 본다)", async () => {
    const adapter = setup();
    pushState("S2");
    await waitFor(() => expect(adapter.sent).toHaveLength(1));

    act(() => useSessionStore.getState().resetLive());
    pushState("S2");
    await waitFor(() => expect(adapter.sent).toHaveLength(2));
  });

  it("`주의·위험만` 기준이면 S2 미만 변화는 보내지 않는다", async () => {
    const adapter = setup({ level: "high" });
    pushState("S0");
    pushState("S1");
    expect(adapter.sent).toHaveLength(0);

    pushState("S2");
    await waitFor(() => expect(adapter.sent).toHaveLength(1));
  });

  it("원격 알림이 꺼져 있으면 보내지 않는다", async () => {
    const adapter = setup({ enabled: false });
    pushState("S2");
    expect(adapter.sent).toHaveLength(0);
  });

  it("실시간 판정이면 판정 출처를 함께 보낸다", async () => {
    const adapter = setup();
    pushState("S2", 64, true, "vlm+embedding");

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).toContain("판정 VLM + 임베딩");
    expect(adapter.sent[0].message).toContain("웹캠");
  });

  it("휴리스틱 폴백이면 휴리스틱으로 보낸다", async () => {
    const adapter = setup();
    pushState("S3", 90, true, "heuristic");

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).toContain("판정 휴리스틱");
  });

  it("모의 세션 판정에는 판정 출처를 붙이지 않는다(모드로 밝힌다)", async () => {
    const adapter = setup();
    useSessionStore.setState({ mode: "mock" });
    pushState("S2", 64, true, "heuristic");

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).toContain("· 모의");
    expect(adapter.sent[0].message).not.toContain("판정 ");
  });

  it("샘플 타임라인 데모(모의 판정)에도 판정 출처를 붙이지 않는다", async () => {
    const adapter = setup();
    useSessionStore.setState({ mode: "sample", sampleLive: false });
    pushState("S2", 64, true, "heuristic");

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).not.toContain("판정 ");
  });

  it("방 코드가 없으면 보내지 않는다", async () => {
    const adapter = setup({ room: "" });
    pushState("S3");
    expect(adapter.sent).toHaveLength(0);
  });

  it("미탐지(냄비 화면 아님)에는 알림을 보내지 않고, 냄비가 다시 잡히면 새 변경으로 보낸다", async () => {
    const adapter = setup();
    pushState("S0", 0, false);
    expect(adapter.sent).toHaveLength(0);

    // 직전 단계를 잊었으므로, 냄비가 다시 잡혀 같은 단계라도 보낸다.
    pushState("S3", 90);
    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).toContain("[S3]");
  });

  it("전송이 실패하면 화면에 이유를 남긴다", async () => {
    const adapter = setup();
    adapter.failNext = "네트워크가 끊겼습니다";
    pushState("S2");

    await waitFor(() =>
      expect(useSessionStore.getState().remoteStatus).toMatchObject({
        kind: "error",
        message: "네트워크가 끊겼습니다",
      }),
    );
  });

  it("단계가 바뀔 때는 지금 화면의 캐처 썸네일을 함께 보낸다", async () => {
    const adapter = setup({ roiPreview: "data:image/jpeg;base64,cm9p" });
    pushState("S3", 90);

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).toContain(`img:${THUMBNAIL}`);
    // 이미지가 머리줄·캐션을 갈아엎지 않는다.
    expect(adapter.sent[0].message.split("\n")[0]).toContain("[S3] 넘침 위험");
    expect(adapter.sent[0].message.split("\n")[1]).toBe("S3 관찰 문장");
  });

  it("같은 단계가 반복되는 틱에는 이미지도 다시 보내지 않는다", async () => {
    const adapter = setup({ roiPreview: "data:image/jpeg;base64,cm9p" });
    pushState("S2");
    await waitFor(() => expect(adapter.sent).toHaveLength(1));

    pushState("S2", 66);
    pushState("S2", 70);
    expect(adapter.sent).toHaveLength(1);
  });

  it("화면 캐처가 없으면 텍스트만 보낸다", async () => {
    const adapter = setup({ roiPreview: null });
    pushState("S2");

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).not.toContain("img:");
  });

  it("이미지가 붙은 전송이 실패하면 텍스트만으로 한 번 더 보낸다", async () => {
    const adapter = setup({ roiPreview: "data:image/jpeg;base64,cm9p" });
    adapter.failNext = "ntfy 응답 413";
    pushState("S3", 90);

    await waitFor(() => expect(adapter.sent).toHaveLength(1));
    expect(adapter.sent[0].message).not.toContain("img:");
    expect(adapter.sent[0].message).toContain("[S3]");
    expect(useSessionStore.getState().remoteStatus.kind).toBe("ok");
  });
});
