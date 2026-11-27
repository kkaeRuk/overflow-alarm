import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_ROI, DEFAULT_SETTINGS, DEFAULT_SAMPLE_ID, MOCK_SESSION } from "@/lib/config";
import { useSessionStore } from "@/store/session";

function resetStore() {
  useSessionStore.setState({
    mode: "mock",
    sampleId: DEFAULT_SAMPLE_ID,
    file: null,
    videoReady: false,
    roi: DEFAULT_ROI,
    roiPreview: null,
    lastSampleAt: null,
    settings: DEFAULT_SETTINGS,
    settingsOpen: false,
    logs: [],
    riskSeries: [],
    latest: null,
    latestCaption: null,
    mockElapsed: 0,
    mockPlaying: false,
  });
}

beforeEach(resetStore);

describe("모의 세션 재생 (1단계 확인 항목)", () => {
  it("재생을 누르면 0초 로그가 즉시 쌓이고 1초씩 늘어난다", () => {
    useSessionStore.getState().playMock();
    const first = useSessionStore.getState();
    expect(first.mockPlaying).toBe(true);
    expect(first.mockElapsed).toBe(1);
    expect(first.logs).toHaveLength(1);
    expect(first.logs[0].t).toBe(0);
    expect(first.latest?.state).toBe("S0");
    expect(first.riskSeries).toHaveLength(1);

    useSessionStore.getState().recordMockTick();
    expect(useSessionStore.getState().mockElapsed).toBe(2);
    expect(useSessionStore.getState().logs).toHaveLength(2);
  });

  it("90초 세션이 끝까지 돌고 자동으로 멈춘다", () => {
    useSessionStore.getState().playMock();
    for (let i = 0; i < 200; i += 1) useSessionStore.getState().recordMockTick();

    const state = useSessionStore.getState();
    expect(state.mockPlaying).toBe(false);
    expect(state.mockElapsed).toBe(MOCK_SESSION.durationSec);
    expect(state.logs).toHaveLength(MOCK_SESSION.durationSec);
    expect(state.logs[0].t).toBe(0);
    expect(state.logs[state.logs.length - 1].t).toBe(MOCK_SESSION.durationSec - 1);
  });

  it("70초에 S3로 올라가고 85초에 다시 S2로 내려온다", () => {
    useSessionStore.getState().playMock();
    for (let i = 0; i < 200; i += 1) useSessionStore.getState().recordMockTick();

    const byT = new Map(useSessionStore.getState().logs.map((log) => [log.t, log]));
    expect(byT.get(69)?.state).toBe("S2");
    expect(byT.get(70)?.state).toBe("S3");
    expect(byT.get(84)?.state).toBe("S3");
    expect(byT.get(85)?.state).toBe("S2");
    expect(byT.get(70)?.risk).toBeGreaterThanOrEqual(85);
  });

  it("일시정지하면 시간이 멈춘다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().recordMockTick();
    useSessionStore.getState().pauseMock();
    const elapsed = useSessionStore.getState().mockElapsed;
    useSessionStore.getState().recordMockTick();
    expect(useSessionStore.getState().mockElapsed).toBe(elapsed);
  });

  it("리셋하면 로그·차트·판정이 비워진다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().recordMockTick();
    useSessionStore.getState().resetMock();

    const state = useSessionStore.getState();
    expect(state.logs).toHaveLength(0);
    expect(state.riskSeries).toHaveLength(0);
    expect(state.latest).toBeNull();
    expect(state.mockElapsed).toBe(0);
    expect(state.mockPlaying).toBe(false);
  });

  it("끝난 뒤 재생을 누르면 처음부터 다시 시작한다", () => {
    useSessionStore.getState().playMock();
    for (let i = 0; i < 100; i += 1) useSessionStore.getState().recordMockTick();
    expect(useSessionStore.getState().mockElapsed).toBe(MOCK_SESSION.durationSec);

    useSessionStore.getState().playMock();
    const state = useSessionStore.getState();
    expect(state.mockElapsed).toBe(1);
    expect(state.logs).toHaveLength(1);
  });

  it("영상 모드로 바꾸면 모의 재생이 멈춘다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().setMode("sample");
    expect(useSessionStore.getState().mockPlaying).toBe(false);
    expect(useSessionStore.getState().roiPreview).toBeNull();
  });
});

describe("설정", () => {
  it("위험 기준선이 주의 기준선보다 낮아지면 자동으로 보정한다", () => {
    useSessionStore.getState().updateSettings({ caution: 80, danger: 70 });
    const { caution, danger } = useSessionStore.getState().settings;
    expect(danger).toBeGreaterThan(caution);
  });

  it("범위를 벗어난 값은 경계로 잘린다", () => {
    useSessionStore.getState().updateSettings({ analysisFps: 99 });
    expect(useSessionStore.getState().settings.analysisFps).toBe(10);
  });

  it("ROI 초기화는 기본 중앙 60%×60%로 돌린다", () => {
    useSessionStore.getState().setRoi({ x: 0.05, y: 0.1, w: 0.3, h: 0.3 });
    useSessionStore.getState().resetRoi();
    expect(useSessionStore.getState().roi).toEqual(DEFAULT_ROI);
  });

  it("ROI는 정규화 좌표로 저장된다(화면 밖으로 나가면 안으로 밀린다)", () => {
    useSessionStore.getState().setRoi({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 });
    const roi = useSessionStore.getState().roi;
    expect(roi.x + roi.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(roi.y + roi.h).toBeLessThanOrEqual(1 + 1e-9);
  });
});
