import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import Home from "@/app/page";
import { AlertBanner } from "@/components/AlertBanner";
import { CaptionLog } from "@/components/CaptionLog";
import { RiskChart } from "@/components/RiskChart";
import { SettingsPanel } from "@/components/SettingsPanel";
import { StateBadge } from "@/components/StateBadge";
import { DEFAULT_ROI, DEFAULT_SETTINGS, DEFAULT_SAMPLE_ID } from "@/lib/config";
import { EVIDENCE_BY_STATE } from "@/lib/mockSession";
import { EMPTY_VLM } from "@/lib/vlmClient";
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
    sampleLive: false,
    vlm: EMPTY_VLM,
    liveSource: null,
    vlmError: null,
    viewRotation: 0,
  });
  window.localStorage.clear();
}

/** 실시간(웹캠·파일·샘플) 로그 한 줄을 store에 직접 밀어 넣는다. */
function pushLiveLog(analyzer: "heuristic" | "vlm" | "vlm+embedding") {
  const t = 3;
  const probs = { S0: 0.04, S1: 0.14, S2: 0.71, S3: 0.09, S4: 0.02 };
  const similarities =
    analyzer === "vlm+embedding"
      ? { S0: 0.212, S1: 0.318, S2: 0.641, S3: 0.402, S4: 0.155 }
      : undefined;
  const caption = {
    t,
    stateHint: "S2" as const,
    evidence: EVIDENCE_BY_STATE.S2,
    captionKo: "표면 전체에서 큰 기포가 터지고 액면이 요동칩니다.",
    captionEn: "Large bubbles burst across the surface.",
    confidence: 0.72,
  };
  useSessionStore.getState().pushLiveLog(
    {
      id: `live-${analyzer}`,
      t,
      state: "S2",
      stateHint: "S2",
      risk: 64,
      probs,
      confidence: 0.72,
      captionKo: caption.captionKo,
      captionEn: caption.captionEn,
      evidence: caption.evidence,
      hold: false,
      captionLatencyMs: analyzer === "heuristic" ? null : 1250,
      source: "live",
      analyzer,
      similarities,
    },
    { t, state: "S2", risk: 64, probs, hold: false, similarities },
    caption,
  );
}

function runMockTo(seconds: number) {
  useSessionStore.getState().playMock();
  for (let i = 0; i < seconds; i += 1) useSessionStore.getState().recordMockTick();
}

/** VLM이 '냄비가 보이지 않는다'고 답한 실시간 로그 한 줄. */
function pushNoPotLog() {
  const t = 4;
  const probs = { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 };
  const evidence = EVIDENCE_BY_STATE.S0;
  const captionKo = "책상과 키보드가 보이며 냄비가 없습니다.";
  const captionEn = "A desk and keyboard are visible; there is no pot.";
  useSessionStore.getState().pushLiveLog(
    {
      id: "live-nopot",
      t,
      state: "S0",
      stateHint: "S0",
      risk: 0,
      probs,
      potPresent: false,
      confidence: 0.8,
      captionKo,
      captionEn,
      evidence,
      hold: false,
      captionLatencyMs: 1500,
      source: "live",
      analyzer: "vlm",
      basis: "VLM이 ROI에서 조리 용기를 찾지 못함(pot_present=false) → 미탐지",
    },
    { t, state: "S0", risk: 0, probs, potPresent: false, hold: false },
    { t, stateHint: "S0", evidence, captionKo, captionEn, confidence: 0.8, potPresent: false },
  );
}

beforeEach(resetStore);

describe("상태 배지", () => {
  it("판정 전에는 '대기 중'을 보여 준다", () => {
    render(<StateBadge />);
    expect(screen.getByText("대기 중")).toBeTruthy();
  });

  it("30초에 도달하면 색·아이콘·텍스트 3중 표기로 넘침 위험을 보여 준다", () => {
    runMockTo(30);
    const { container } = render(<StateBadge />);

    expect(screen.getAllByText("넘침 위험").length).toBeGreaterThan(0);
    expect(screen.getByText(/불 줄이기/)).toBeTruthy();
    expect(screen.getByText("판정 보류 없음")).toBeTruthy();
    // 아이콘: 5단계 레일 + 큰 배지 아이콘
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(6);
  });

  it("40초에는 새 단계 '탄화 위험'과 '불 끄고 환기'를 보여 준다", () => {
    runMockTo(40);
    render(<StateBadge />);

    expect(screen.getAllByText("탄화 위험").length).toBeGreaterThan(0);
    expect(screen.getByText(/불 끄고 환기/)).toBeTruthy();
  });

  it("모의 데이터라는 표기를 숨기지 않는다", () => {
    runMockTo(5);
    render(<StateBadge />);
    expect(screen.getByText("모의 데이터")).toBeTruthy();
  });
});

describe("미탐지(냄비 화면 아님)", () => {
  it("냄비가 없으면 상태 카드에 미탐지·냄비 화면 아님·할 일을 보여 주고 5단계 칩은 모두 끈다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushNoPotLog();
    const { container } = render(<StateBadge />);

    expect(screen.getAllByText("미탐지").length).toBeGreaterThan(0);
    expect(screen.getByText("냄비 화면 아님")).toBeTruthy();
    expect(screen.getByText(/냄비를 비춰 주세요/)).toBeTruthy();
    expect(screen.getByText(/5단계 판정 없음/)).toBeTruthy();
    expect(container.textContent).toContain("위험도");
    // 5단계 레일에서 어느 단계도 활성이 아니다.
    expect(container.querySelectorAll('[aria-current="true"]').length).toBe(0);
    expect(container.textContent).toContain("판정 출처 · VLM");
  });

  it("상단 컴팩트 배지에도 미탐지와 보조 문구가 나온다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushNoPotLog();
    render(<StateBadge compact />);
    expect(screen.getByText("미탐지")).toBeTruthy();
    expect(screen.getByText("냄비 화면 아님")).toBeTruthy();
  });

  it("미탐지는 S3·S4처럼 경고 띠를 띄우지 않는다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushNoPotLog();
    const { container } = render(<AlertBanner />);
    expect(container.querySelector("[role='alert']")).toBeNull();
  });

  it("캡션 로그는 VLM이 본 장면 문장을 그대로 보여 주고 5단계 확률은 감춘다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushNoPotLog();
    const { container } = render(<CaptionLog />);

    expect(container.textContent).toContain("책상과 키보드가 보이며 냄비가 없습니다.");
    const row = container.querySelector("ul li button") as HTMLButtonElement;
    fireEvent.click(row);

    expect(container.textContent).toContain("냄비 화면 아님");
    expect(container.textContent).toContain("5단계 판정을 하지 않았습니다");
    expect(container.textContent).toContain("판정 미탐지");
    expect(container.textContent).not.toContain("상태별 확률");
  });

  it("위험도 차트는 현재 값을 미탐지로 표시한다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushNoPotLog();
    const { container } = render(<RiskChart />);
    expect(container.textContent).toContain("미탐지");
  });

  it("모의·샘플의 S0(잔잔한 물)은 미탐지가 아니라 정상 S0로 남는다", () => {
    runMockTo(5);
    const { container } = render(<StateBadge />);
    expect(screen.getAllByText("안전(잔잔)").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("미탐지");
    expect(container.querySelectorAll('[aria-current="true"]').length).toBe(1);
  });
});

describe("경고 알림", () => {
  it("탄화 위험에서는 수분 증발·눌어붙음 경고를 띄운다", () => {
    runMockTo(40);
    render(<AlertBanner />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("수분 증발 · 바닥 눌어붙음/탄화 위험")).toBeTruthy();
    expect(screen.getByText(/불을 끄고 창문을 열어/)).toBeTruthy();
    expect(screen.getByText("모의 알림")).toBeTruthy();
  });

  it("넘침 위험에서는 불을 줄이라는 경고를 띄운다", () => {
    runMockTo(30);
    render(<AlertBanner />);
    expect(screen.getByText("거품이 테두리까지 찼습니다")).toBeTruthy();
  });

  it("안전 구간에서는 아무것도 띄우지 않는다", () => {
    runMockTo(5);
    const { container } = render(<AlertBanner />);
    expect(container.querySelector("[role='alert']")).toBeNull();
  });
});

describe("캡션 로그", () => {
  it("최근 로그를 최신순으로 쌓고 지연을 표시한다", () => {
    runMockTo(3);
    const { container } = render(<CaptionLog />);

    expect(container.textContent).toContain("최근 4건");
    expect(screen.getAllByText(/물 표면이 잔잔/).length).toBeGreaterThan(0);
    // 모의 지연(1.2~2.4초)이 초 단위로 표시된다
    expect(container.textContent).toMatch(/\d\.\ds/);
  });

  it("01_preheat 샘플을 재생하면 예열 문장이 로그에 쌓인다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId("01_preheat");
    useSessionStore.getState().recordSampleTick(2);

    const { container } = render(<CaptionLog />);
    expect(container.textContent).toContain("기포");
    expect(container.textContent).toContain("최근 1건");
  });
});

describe("위험도 차트", () => {
  it("데이터가 쌓이면 기준선과 선을 그린다", () => {
    runMockTo(12);
    const { container } = render(<RiskChart />);

    expect(container.querySelector("svg")).toBeTruthy();
    expect(container.textContent).toContain("주의 60");
    expect(container.textContent).toContain("위험 85");
    expect(container.textContent).toContain("현재");
  });

  it("데이터가 없으면 안내 문구를 보여 준다", () => {
    const { container } = render(<RiskChart />);
    expect(container.textContent).toContain("모의 세션을 재생하면 위험도가 그려집니다");
  });
});

describe("화면 회전 버튼", () => {
  it("폰을 돌리지 않고 영상만 90°씩 돌릴 수 있다", () => {
    const { container } = render(<Home />);
    const wrapper = () => container.querySelector("[data-rotation]");

    expect(wrapper()?.getAttribute("data-rotation")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "화면 90° 회전" }));
    expect(wrapper()?.getAttribute("data-rotation")).toBe("90");
    expect(screen.getByText("지금 90°")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "화면 180° 회전" }));
    expect(wrapper()?.getAttribute("data-rotation")).toBe("180");
  });

  it("'원래대로'를 누르면 각도가 0으로 돌아간다", () => {
    const { container } = render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "화면 90° 회전" }));
    fireEvent.click(screen.getByRole("button", { name: "원래대로" }));
    expect(container.querySelector("[data-rotation]")?.getAttribute("data-rotation")).toBe("0");
  });

  it("예전 '가로로 돌리면 더 편하게 볼 수 있어요' 배지는 더 이상 뜨지 않는다", () => {
    useSessionStore.getState().setMode("webcam");
    const { container } = render(<Home />);
    expect(container.textContent).not.toContain("가로로 돌리면 더 편하게 볼 수 있어요");
    expect(container.textContent).toContain("화면 90° 회전");
  });
});

describe("VLM 설정", () => {
  it("제공자를 고르면 기본 모델명이 채워지고 키는 비밀번호 입력으로 받는다", () => {
    useSessionStore.setState({ settingsOpen: true });
    const { container } = render(<SettingsPanel />);

    const provider = container.querySelector("#vlm-provider") as HTMLSelectElement;
    const model = container.querySelector("#vlm-model") as HTMLInputElement;
    const key = container.querySelector("#vlm-key") as HTMLInputElement;

    expect(provider.value).toBe("none");
    expect(key.getAttribute("type")).toBe("password");

    fireEvent.change(provider, { target: { value: "openai" } });
    expect(model.value).toBe("gpt-4o-mini");

    fireEvent.change(key, { target: { value: "sk-test-1234" } });
    expect(useSessionStore.getState().vlm.apiKey).toBe("sk-test-1234");
    // 키는 브라우저 localStorage에만 저장된다
    expect(window.localStorage.getItem("overflow-alarm:vlm")).toContain("sk-test-1234");
  });

  it("Gemini를 고르면 gemini-2.0-flash가 기본 모델이다", () => {
    useSessionStore.setState({ settingsOpen: true });
    const { container } = render(<SettingsPanel />);
    fireEvent.change(container.querySelector("#vlm-provider") as HTMLSelectElement, {
      target: { value: "gemini" },
    });
    expect((container.querySelector("#vlm-model") as HTMLInputElement).value).toBe(
      "gemini-2.0-flash",
    );
  });

  it("'키 지우기'는 저장된 키를 지운다", () => {
    useSessionStore.setState({
      settingsOpen: true,
      vlm: { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test" },
    });
    render(<SettingsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "키 지우기" }));
    expect(useSessionStore.getState().vlm.apiKey).toBe("");
  });
});

describe("실시간 판정 출처 표시", () => {
  it("상태 배지에 VLM 판정 출처를 밝힌다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushLiveLog("vlm");
    render(<StateBadge />);
    expect(screen.getByText("판정 출처 · VLM")).toBeTruthy();
  });

  it("캡션 로그는 행마다 휴리스틱/VLM을 구분해 보여 준다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushLiveLog("heuristic");
    pushLiveLog("vlm");
    const { container } = render(<CaptionLog />);
    expect(container.textContent).toContain("휴리스틱");
    expect(container.textContent).toContain("VLM");
    expect(container.textContent).toContain("최근 2건");
  });

  it("웹캠·파일 모드가 아니면 모의 데이터 표기를 유지한다", () => {
    runMockTo(5);
    render(<StateBadge />);
    expect(screen.getByText("모의 데이터")).toBeTruthy();
  });
});

describe("탐색 바·건너뛰기·배속", () => {
  it("샘플 모드에 탐색 바, ±5초, 배속 버튼이 함께 있다", () => {
    useSessionStore.getState().setMode("sample");
    const { container } = render(<Home />);

    expect(screen.getByRole("slider", { name: "재생 위치" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "5초 뒤로" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "5초 앞으로" })).toBeTruthy();
    for (const rate of ["0.5x", "1x", "1.5x", "2x"]) {
      expect(screen.getByRole("button", { name: rate })).toBeTruthy();
    }
    expect(container.textContent).toContain("00:00 / 00:00");
  });

  it("파일 모드에도 탐색 바가 있다", () => {
    useSessionStore.getState().setMode("file");
    render(<Home />);
    expect(screen.getByRole("slider", { name: "재생 위치" })).toBeTruthy();
  });

  it("모의 모드에도 탐색 바·±5초·배속이 있고 45초 축을 보여 준다", () => {
    const { container } = render(<Home />);

    const slider = screen.getByRole("slider", { name: "재생 위치" }) as HTMLInputElement;
    expect(slider.max).toBe("45");
    expect(screen.getByRole("button", { name: "5초 뒤로" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "5초 앞으로" })).toBeTruthy();
    for (const rate of ["1x", "1.5x", "2x"]) {
      expect(screen.getByRole("button", { name: rate })).toBeTruthy();
    }
    expect(container.textContent).toContain("00:00 / 00:45");
  });

  it("모의 탐색 바로 옮기면 그 지점의 단계로 맞춰지고 시간도 함께 바뀐다", () => {
    const { container } = render(<Home />);

    fireEvent.change(screen.getByRole("slider", { name: "재생 위치" }), {
      target: { value: "30" },
    });

    const state = useSessionStore.getState();
    expect(state.mockElapsed).toBe(30);
    expect(state.latest?.state).toBe("S3");
    expect(state.logs.at(-1)?.t).toBe(30);
    expect(container.textContent).toContain("00:30 / 00:45");
  });

  it("모의 +5초 버튼은 현재 위치에서 5초 앞으로 간다", () => {
    useSessionStore.setState({ mockElapsed: 20 });
    render(<Home />);

    fireEvent.click(screen.getByRole("button", { name: "5초 앞으로" }));
    expect(useSessionStore.getState().mockElapsed).toBe(25);
    expect(useSessionStore.getState().latest?.state).toBe("S3");
  });

  it("모의 배속을 고르면 store의 모의 배속이 바뀐다", () => {
    render(<Home />);

    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    expect(useSessionStore.getState().mockRate).toBe(2);
    expect(screen.getByRole("button", { name: "2x" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("웹캠 모드에는 탐색 바를 두지 않는다(카메라 생중계라 시간축이 없다)", () => {
    useSessionStore.getState().setMode("webcam");
    const { container } = render(<Home />);
    expect(container.querySelector('input[type="range"]')).toBeNull();
  });

  it("배속 버튼을 누르면 그 배속이 선택된 것으로 표시된다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.setState({ videoReady: true });
    render(<Home />);

    const twoX = screen.getByRole("button", { name: "2x" });
    expect(twoX.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(twoX);
    expect(screen.getByRole("button", { name: "2x" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "1x" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("탐색 바로 옮기면 샘플 판정이 그 지점 단계로 맞춰진다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId("01_preheat");
    const { container } = render(<Home />);

    // jsdom에는 실제 메타데이터가 없어 재생 길이를 직접 알려 준다(실브라우저는 loadedmetadata).
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { value: 5.5, configurable: true });
    fireEvent.loadedMetadata(video);
    expect(container.textContent).toContain("00:00 / 00:05");

    fireEvent.change(screen.getByRole("slider", { name: "재생 위치" }), {
      target: { value: "3" },
    });

    const state = useSessionStore.getState();
    expect(state.latest?.state).toBe("S1");
    expect(state.logs.at(-1)?.t).toBe(3);
    expect(container.textContent).toContain("00:03 / 00:05");
  });
});

describe("샘플 0.5x 시작과 반복 재생", () => {
  it("샘플 실시간 분석을 켜면 0.5x로 시작하고, 배속 버튼으로 바꿀 수 있다", () => {
    useSessionStore.getState().setMode("sample");
    // 배속 버튼은 영상이 준비된 뒤에 눌린다.
    useSessionStore.setState({ videoReady: true });
    render(<Home />);

    // 타임라인 데모에서는 예전과 같이 1x다.
    expect(screen.getByRole("button", { name: "1x" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "실시간 VLM 분석" }));
    expect(screen.getByRole("button", { name: "0.5x" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "1x" }).getAttribute("aria-pressed")).toBe("false");

    // 사용자가 누르면 그 값이 이긴다.
    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    expect(screen.getByRole("button", { name: "2x" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "0.5x" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("모의·파일 모드의 기본 배속은 예전처럼 1x다", () => {
    // 모의 모드
    const mock = render(<Home />);
    expect(screen.getByRole("button", { name: "1x" }).getAttribute("aria-pressed")).toBe("true");
    mock.unmount();

    // 파일 모드(영상 준비 후)
    useSessionStore.getState().setMode("file");
    useSessionStore.setState({ videoReady: true });
    render(<Home />);
    expect(screen.getByRole("button", { name: "1x" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("샘플 영상은 반복 재생되고, 파일 영상은 반복하지 않는다", () => {
    useSessionStore.getState().setMode("sample");
    const sample = render(<Home />);
    const sampleVideo = sample.container.querySelector("video") as HTMLVideoElement;
    expect(sampleVideo.hasAttribute("loop")).toBe(true);
    expect(sample.container.textContent).toContain("클립이 끝나면 자동으로 반복 재생");
    sample.unmount();

    useSessionStore.getState().setMode("file");
    const file = render(<Home />);
    const fileVideo = file.container.querySelector("video") as HTMLVideoElement;
    expect(fileVideo.hasAttribute("loop")).toBe(false);
  });
});

describe("샘플 실시간 VLM 분석 토글", () => {
  it("타임라인 데모가 기본이고, 토글을 누르면 실시간 분석으로 바뀐다", () => {
    useSessionStore.getState().setMode("sample");
    render(<Home />);

    const timeline = screen.getByRole("button", { name: "타임라인 데모" });
    const live = screen.getByRole("button", { name: "실시간 VLM 분석" });
    expect(timeline.getAttribute("aria-pressed")).toBe("true");
    expect(live.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(live);

    expect(useSessionStore.getState().sampleLive).toBe(true);
    expect(
      screen.getByRole("button", { name: "실시간 VLM 분석" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("실시간 분석을 켜면 타임라인 데모 문구 대신 파이프라인 안내를 보여 준다", () => {
    useSessionStore.getState().setMode("sample");
    const { container } = render(<Home />);
    expect(container.textContent).toContain("이 영상을 실제 VLM+임베딩 파이프라인으로 분석합니다");

    fireEvent.click(screen.getByRole("button", { name: "실시간 VLM 분석" }));
    expect(container.textContent).toContain("실시간 VLM 분석은 샘플 영상을 재생하면서");
  });
});

describe("판정 출처와 임베딩 근거", () => {
  it("VLM+임베딩 판정이면 배지에 그대로 밝히고 5개 상태 확률을 보여 준다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushLiveLog("vlm+embedding");
    const { container } = render(<StateBadge />);

    expect(screen.getByText("판정 출처 · VLM + 임베딩")).toBeTruthy();
    expect(container.textContent).toContain("임베딩 유사도");
    expect(container.textContent).toContain("S2 0.641");
    expect(container.textContent).toContain("71%");
  });

  it("키가 없어 휴리스틱으로 도는 것을 '키 미입력 폴백'으로 밝힌다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushLiveLog("heuristic");
    render(<StateBadge />);
    expect(screen.getByText("판정 출처 · 휴리스틱(키 미입력 폴백)")).toBeTruthy();
  });

  it("캡션 로그 근거 펼침에 상태별 유사도·확률이 나온다", () => {
    useSessionStore.setState({ mode: "webcam" });
    pushLiveLog("vlm+embedding");
    const { container } = render(<CaptionLog />);

    const row = container.querySelector("ul li button") as HTMLButtonElement;
    fireEvent.click(row);

    expect(container.textContent).toContain("상태별 의미 유사도 · 확률");
    expect(container.textContent).toContain("0.641");
    expect(container.textContent).toContain("VLM 힌트 S2");
  });
});

describe("기준 프레임 다시 잡기", () => {
  it("실시간 분석 화면(파일 모드)에 기준 다시 잡기 버튼이 있다", () => {
    useSessionStore.getState().setMode("file");
    const { container } = render(<Home />);

    expect(screen.getByRole("button", { name: "기준 다시 잡기" })).toBeTruthy();
    expect(container.textContent).toContain("기준 프레임");
    // 재생 전에는 잡을 프레임이 없으므로 안내만 둔다.
    expect(container.textContent).toContain("아직 없음");
  });

  it("웹캠 모드에도 있다", () => {
    useSessionStore.getState().setMode("webcam");
    render(<Home />);
    expect(screen.getByRole("button", { name: "기준 다시 잡기" })).toBeTruthy();
  });

  it("모의·타임라인 데모 화면에는 두지 않는다", () => {
    render(<Home />);
    expect(screen.queryByRole("button", { name: "기준 다시 잡기" })).toBeNull();
  });
});

describe("화면 골격", () => {
  it("제목·모드 전환·모의 세션 안내·ROI 영역이 한 화면에 있다", () => {
    const { container } = render(<Home />);

    expect(screen.getByRole("heading", { name: "Stock Overflow" })).toBeTruthy();
    expect(container.textContent).toContain("실시간 냄비 상태 알리미");
    // 2026-12-01 사용자 요청: "주방은 소리가 없진 않으니까" — 소리 없는 주방 문구는 쓰지 않는다.
    expect(container.textContent).not.toContain("소리 없는");
    expect(container.textContent).not.toContain("소리없는");
    for (const label of ["모의", "샘플", "파일", "웹캠"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(container.textContent).toContain("모의 세션");
    expect(container.textContent).toContain("모의 데이터");
    // 모의 모드에는 검은 화면 대신 실제 끓는 물 클립이 반복 재생된다.
    const video = container.querySelector("video");
    expect(video?.getAttribute("src")).toContain("mock_boiling.mp4");
    expect(video?.hasAttribute("loop")).toBe(true);
    expect(screen.getByRole("group", { name: /냄비 영역/ })).toBeTruthy();
    expect(container.textContent).toContain("ROI · 이 안만 봅니다");
    expect(container.textContent).toContain("ROI 크롭 미리보기");
  });
});
