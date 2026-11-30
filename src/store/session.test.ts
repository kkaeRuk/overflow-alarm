import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_ROI, DEFAULT_SETTINGS, DEFAULT_SAMPLE_ID, MOCK_SESSION } from "@/lib/config";
import { EVIDENCE_BY_STATE } from "@/lib/mockSession";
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
    mockRate: 1,
    sampleElapsed: 0,
  });
}

/** 실시간 분석 로그 한 줄을 store에 직접 밀어 넣는다. */
function pushLive(
  t: number,
  state: "S0" | "S1" | "S2" | "S3" | "S4",
  options?: { appendLog?: boolean },
) {
  const probs = { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0, [state]: 1 } as Record<
    "S0" | "S1" | "S2" | "S3" | "S4",
    number
  >;
  useSessionStore.getState().pushLiveLog(
    {
      id: `live-${t}`,
      t,
      state,
      stateHint: state,
      risk: 10 * (Number(state[1]) + 1),
      probs,
      confidence: 0.7,
      captionKo: `${state} 캡션`,
      captionEn: `${state} caption`,
      evidence: EVIDENCE_BY_STATE[state],
      hold: false,
      captionLatencyMs: null,
      source: "live",
      analyzer: "heuristic",
    },
    { t, state, risk: 10 * (Number(state[1]) + 1), probs, hold: false },
    {
      t,
      stateHint: state,
      evidence: EVIDENCE_BY_STATE[state],
      captionKo: `${state} 캡션`,
      captionEn: `${state} caption`,
      confidence: 0.7,
    },
    options,
  );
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

  it("45초 세션이 끝까지 돌고 자동으로 멈춘다", () => {
    useSessionStore.getState().playMock();
    for (let i = 0; i < 200; i += 1) useSessionStore.getState().recordMockTick();

    const state = useSessionStore.getState();
    expect(state.mockPlaying).toBe(false);
    expect(state.mockElapsed).toBe(MOCK_SESSION.durationSec);
    expect(state.logs).toHaveLength(MOCK_SESSION.durationSec);
    expect(state.logs[0].t).toBe(0);
    expect(state.logs[state.logs.length - 1].t).toBe(MOCK_SESSION.durationSec - 1);
  });

  it("25초에 S3로 올라가 35초부터 S4(탄화)가 된다", () => {
    useSessionStore.getState().playMock();
    for (let i = 0; i < 200; i += 1) useSessionStore.getState().recordMockTick();

    const byT = new Map(useSessionStore.getState().logs.map((log) => [log.t, log]));
    expect(byT.get(24)?.state).toBe("S2");
    expect(byT.get(25)?.state).toBe("S3");
    expect(byT.get(34)?.state).toBe("S3");
    expect(byT.get(35)?.state).toBe("S4");
    expect(byT.get(44)?.state).toBe("S4");
    expect(byT.get(25)?.risk).toBeGreaterThanOrEqual(85);
    expect(byT.get(40)?.risk).toBeGreaterThanOrEqual(90);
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
    for (let i = 0; i < 200; i += 1) useSessionStore.getState().recordMockTick();
    expect(useSessionStore.getState().mockElapsed).toBe(MOCK_SESSION.durationSec);

    useSessionStore.getState().playMock();
    const state = useSessionStore.getState();
    expect(state.mockElapsed).toBe(1);
    expect(state.logs).toHaveLength(1);
  });

  it("영상 모드로 바꾸면 모의 재생이 멈추고 위치도 0초로 돌아간다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().recordMockTick();
    useSessionStore.getState().setMode("sample");

    expect(useSessionStore.getState().mockPlaying).toBe(false);
    expect(useSessionStore.getState().mockElapsed).toBe(0);
    expect(useSessionStore.getState().roiPreview).toBeNull();
  });
});

describe("모의 세션 탐색 바", () => {
  it("이동한 초의 판정으로 바로 맞춘다", () => {
    useSessionStore.getState().syncMockPosition(30);

    const state = useSessionStore.getState();
    expect(state.mockElapsed).toBe(30);
    expect(state.latest?.state).toBe("S3");
    expect(state.latest?.risk).toBeGreaterThanOrEqual(85);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0].t).toBe(30);
    expect(state.latestCaption?.captionKo).toContain("거품");
  });

  it("뒤로 감으면 그 뒤(미래)의 로그·차트를 지운다", () => {
    useSessionStore.getState().playMock();
    // playMock이 0초를 한 번 쌓고, 틱마다 1초씩 늘어난다 → 0~39초 로그 40건.
    for (let i = 0; i < 39; i += 1) useSessionStore.getState().recordMockTick();
    expect(useSessionStore.getState().logs).toHaveLength(40);
    expect(useSessionStore.getState().mockElapsed).toBe(40);

    useSessionStore.getState().syncMockPosition(10);

    const state = useSessionStore.getState();
    expect(state.logs.map((log) => log.t)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(state.riskSeries.map((point) => point.t)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(state.latest?.state).toBe("S1");
    expect(state.mockPlaying).toBe(true);
  });

  it("끝(45초)을 넘는 위치는 마지막 프레임으로 잘리고 재생을 멈춘다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().syncMockPosition(999);

    const state = useSessionStore.getState();
    expect(state.mockElapsed).toBe(MOCK_SESSION.durationSec);
    expect(state.mockPlaying).toBe(false);
    expect(state.latest?.state).toBe("S4");
    expect(state.logs.at(-1)?.t).toBe(MOCK_SESSION.durationSec - 1);
    expect(state.riskSeries.at(-1)?.t).toBe(MOCK_SESSION.durationSec - 1);
  });

  it("탐색 직후 틱이 같은 초를 두 번 쌓지 않는다", () => {
    useSessionStore.getState().playMock();
    useSessionStore.getState().syncMockPosition(20);
    useSessionStore.getState().recordMockTick();

    const state = useSessionStore.getState();
    expect(state.logs.filter((log) => log.t === 20)).toHaveLength(1);
    expect(state.mockElapsed).toBe(21);
  });

  it("배속은 0 이하를 받으면 1x로 되돌린다", () => {
    useSessionStore.getState().setMockRate(2);
    expect(useSessionStore.getState().mockRate).toBe(2);
    useSessionStore.getState().setMockRate(0);
    expect(useSessionStore.getState().mockRate).toBe(1);
  });

  it("모의 모드가 아니면 탐색을 무시한다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().syncMockPosition(30);
    expect(useSessionStore.getState().logs).toHaveLength(0);
    expect(useSessionStore.getState().mockElapsed).toBe(0);
  });
});

describe("샘플 모드의 모의 판정(01_preheat·02_boil)", () => {
  function selectSample(id: string) {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId(id);
  }

  it("재생 위치에 따라 1초에 한 줄씩 쌓인다", () => {
    selectSample("02_boil");
    useSessionStore.getState().recordSampleTick(1.2);
    useSessionStore.getState().recordSampleTick(2.9);

    const state = useSessionStore.getState();
    expect(state.logs).toHaveLength(2);
    expect(state.logs[0].t).toBe(1);
    expect(state.logs[1].t).toBe(2);
    expect(state.latest?.state).toBe("S2");
    expect(state.sampleElapsed).toBe(3);
  });

  it("같은 초에 여러 번 들어와도 로그는 한 건만 늘어난다", () => {
    selectSample("02_boil");
    useSessionStore.getState().recordSampleTick(4.1);
    useSessionStore.getState().recordSampleTick(4.6);
    useSessionStore.getState().recordSampleTick(4.9);

    expect(useSessionStore.getState().logs).toHaveLength(1);
  });

  it("01_preheat는 클립 끝까지 S1(예열)로 남는다", () => {
    selectSample("01_preheat");
    useSessionStore.getState().recordSampleTick(4.9);

    const state = useSessionStore.getState();
    expect(state.latest?.state).toBe("S1");
    expect(state.latest?.risk).toBeGreaterThanOrEqual(29);
    expect(state.latest?.risk).toBeLessThanOrEqual(39);
    expect(state.latestCaption?.captionKo).toContain("기포");
  });

  it("클립 길이를 넘어가면 더 쌓지 않는다", () => {
    selectSample("01_preheat");
    useSessionStore.getState().recordSampleTick(6);
    useSessionStore.getState().recordSampleTick(30);

    expect(useSessionStore.getState().logs).toHaveLength(0);
  });

  it("다른 클립으로 바꾸면 이전 로그·판정이 비워진다", () => {
    selectSample("02_boil");
    useSessionStore.getState().recordSampleTick(8);
    useSessionStore.getState().setSampleId("03_overflow");

    const state = useSessionStore.getState();
    expect(state.logs).toHaveLength(0);
    expect(state.latest).toBeNull();
    expect(state.sampleElapsed).toBe(0);
  });

  it("타임라인이 없는 클립은 모의 판정을 쌓지 않는다", () => {
    selectSample("03_overflow");
    useSessionStore.getState().recordSampleTick(2);

    expect(useSessionStore.getState().logs).toHaveLength(0);
  });
});

describe("탐색 바로 위치를 옮겼을 때", () => {
  function selectSample(id: string) {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId(id);
  }

  it("샘플 타임라인은 이동한 지점의 단계로 바로 맞춰진다", () => {
    selectSample("02_boil");
    useSessionStore.getState().syncSamplePosition(10.6);

    const state = useSessionStore.getState();
    expect(state.latest?.state).toBe("S2");
    expect(state.latest?.risk).toBeGreaterThanOrEqual(53);
    expect(state.sampleElapsed).toBe(11);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0].t).toBe(10);
  });

  it("뒤로 감으면 그 뒤(미래)의 로그·차트를 지운다", () => {
    selectSample("02_boil");
    for (const t of [1, 2, 3, 9, 11]) useSessionStore.getState().recordSampleTick(t);
    expect(useSessionStore.getState().logs).toHaveLength(5);

    useSessionStore.getState().syncSamplePosition(2);

    const state = useSessionStore.getState();
    expect(state.logs.map((log) => log.t)).toEqual([1, 2]);
    expect(state.riskSeries.map((point) => point.t)).toEqual([1, 2]);
    expect(state.latest?.state).toBe("S2");
    expect(state.sampleElapsed).toBe(3);
  });

  it("끝을 넘는 위치는 마지막 정수 초로 잘린다", () => {
    selectSample("01_preheat");
    useSessionStore.getState().syncSamplePosition(999);
    expect(useSessionStore.getState().latest?.state).toBe("S1");
    // 5.5초 클립이라 마지막으로 볼 수 있는 정수 초는 5초다(로그 시간이 4.5처럼 소수로 남지 않는다).
    expect(useSessionStore.getState().logs[0].t).toBe(5);
  });

  it("타임라인이 없는 클립에서는 아무 일도 하지 않는다", () => {
    selectSample("03_overflow");
    useSessionStore.getState().syncSamplePosition(3);
    expect(useSessionStore.getState().logs).toHaveLength(0);
    expect(useSessionStore.getState().latest).toBeNull();
  });
});

describe("샘플 실시간 분석 전환", () => {
  it("실시간 분석을 켜면 이전 모의 타임라인 로그를 비운다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId("02_boil");
    useSessionStore.getState().recordSampleTick(8);
    expect(useSessionStore.getState().logs).toHaveLength(1);

    useSessionStore.getState().setSampleLive(true);

    const state = useSessionStore.getState();
    expect(state.sampleLive).toBe(true);
    expect(state.logs).toHaveLength(0);
    expect(state.latest).toBeNull();
    expect(state.liveSource).toBeNull();
  });

  it("실시간 분석 로그는 위치를 뒤로 감으면 그 이후가 지워진다", () => {
    useSessionStore.getState().setMode("file");
    pushLive(0, "S0");
    pushLive(1, "S1");
    pushLive(2, "S2");
    pushLive(3, "S3");

    useSessionStore.getState().pruneLiveAfter(1.4);

    const state = useSessionStore.getState();
    expect(state.logs.map((log) => log.t)).toEqual([0, 1]);
    expect(state.riskSeries.map((point) => point.t)).toEqual([0, 1]);
    // 마지막 남은 로그로 판정도 되돌린다.
    expect(state.latest?.state).toBe("S1");
    expect(state.latestCaption?.captionKo).toBe("S1 캡션");
  });

  it("앞으로 갈 때는 기존 로그를 지우지 않는다", () => {
    useSessionStore.getState().setMode("file");
    pushLive(0, "S0");
    pushLive(1, "S1");
    useSessionStore.getState().pruneLiveAfter(30);
    expect(useSessionStore.getState().logs).toHaveLength(2);
  });

  it("이어 받은 틱은 캡션 로그를 늘리지 않고 판정·차트만 이어 준다", () => {
    useSessionStore.getState().setMode("file");
    pushLive(0, "S1");
    // 다음 VLM 응답 전, 직전 판정을 그대로 이어 받은 틱.
    pushLive(1, "S1", { appendLog: false });

    const state = useSessionStore.getState();
    // 같은 캡션 줄이 몇 초마다 다시 쌓이지 않는다.
    expect(state.logs).toHaveLength(1);
    // 하지만 상태 배지·판정·차트는 이어 받은 값으로 최신이다.
    expect(state.latest?.t).toBe(1);
    expect(state.latestCaption?.captionKo).toBe("S1 캡션");
    expect(state.riskSeries.map((point) => point.t)).toEqual([0, 1]);
  });

  it("같은 영상을 처음부터 다시 볼 때 실시간 로그를 비운다", () => {
    useSessionStore.getState().setMode("file");
    pushLive(0, "S0");
    useSessionStore.getState().resetLive();

    const state = useSessionStore.getState();
    expect(state.logs).toHaveLength(0);
    expect(state.latest).toBeNull();
    expect(state.liveSource).toBeNull();
  });
});

describe("설정", () => {
  it("위험 기준선이 주의 기준선보다 낮아지면 자동으로 보정한다", () => {
    useSessionStore.getState().updateSettings({ caution: 80, danger: 70 });
    const { caution, danger } = useSessionStore.getState().settings;
    expect(danger).toBeGreaterThan(caution);
  });

  it("범위를 벗어난 값은 경계로 잘린다", () => {
    useSessionStore.getState().updateSettings({ analysisIntervalSec: 99 });
    expect(useSessionStore.getState().settings.analysisIntervalSec).toBe(15);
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
