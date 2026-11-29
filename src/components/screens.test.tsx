import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import Home from "@/app/page";
import { AlertBanner } from "@/components/AlertBanner";
import { CaptionLog } from "@/components/CaptionLog";
import { RiskChart } from "@/components/RiskChart";
import { StateBadge } from "@/components/StateBadge";
import { DEFAULT_ROI, DEFAULT_SETTINGS, DEFAULT_SAMPLE_ID } from "@/lib/config";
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
    sampleElapsed: 0,
  });
}

function runMockTo(seconds: number) {
  useSessionStore.getState().playMock();
  for (let i = 0; i < seconds; i += 1) useSessionStore.getState().recordMockTick();
}

beforeEach(resetStore);

describe("상태 배지", () => {
  it("판정 전에는 '대기 중'을 보여 준다", () => {
    render(<StateBadge />);
    expect(screen.getByText("대기 중")).toBeTruthy();
  });

  it("70초에 도달하면 색·아이콘·텍스트 3중 표기로 넘침 위험을 보여 준다", () => {
    runMockTo(75);
    const { container } = render(<StateBadge />);

    expect(screen.getAllByText("넘침 위험").length).toBeGreaterThan(0);
    expect(screen.getByText(/불 줄이기/)).toBeTruthy();
    expect(screen.getByText("판정 보류 없음")).toBeTruthy();
    // 아이콘: 5단계 레일 + 큰 배지 아이콘
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(6);
  });

  it("100초에는 새 단계 '탄화 위험'과 '불 끄고 환기'를 보여 준다", () => {
    runMockTo(101);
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

describe("경고 알림", () => {
  it("탄화 위험에서는 수분 증발·눌어붙음 경고를 띄운다", () => {
    runMockTo(101);
    render(<AlertBanner />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("수분 증발 · 바닥 눌어붙음/탄화 위험")).toBeTruthy();
    expect(screen.getByText(/불을 끄고 창문을 열어/)).toBeTruthy();
    expect(screen.getByText("모의 알림")).toBeTruthy();
  });

  it("넘침 위험에서는 불을 줄이라는 경고를 띄운다", () => {
    runMockTo(75);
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

  it("04_scorched 샘플을 재생하면 탄화 문장이 로그에 쌓인다", () => {
    useSessionStore.getState().setMode("sample");
    useSessionStore.getState().setSampleId("04_scorched");
    useSessionStore.getState().recordSampleTick(14);

    const { container } = render(<CaptionLog />);
    expect(container.textContent).toContain("탄화");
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

describe("웹캠 세로 화면 안내", () => {
  it("세로 화면에서는 가로 전환 안내를 띄우고, 닫으면 사라진다", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("portrait"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    try {
      useSessionStore.getState().setMode("webcam");
      const { container } = render(<Home />);

      expect(container.textContent).toContain("가로로 돌리면 더 편하게 볼 수 있어요");
      fireEvent.click(screen.getByRole("button", { name: "가로 전환 안내 닫기" }));
      expect(container.textContent).not.toContain("가로로 돌리면 더 편하게 볼 수 있어요");
    } finally {
      window.matchMedia = original;
    }
  });

  it("가로 화면에서는 안내를 띄우지 않는다", () => {
    useSessionStore.getState().setMode("webcam");
    const { container } = render(<Home />);
    expect(container.textContent).not.toContain("가로로 돌리면 더 편하게 볼 수 있어요");
  });
});

describe("화면 골격", () => {
  it("제목·모드 전환·모의 세션 안내·ROI 영역이 한 화면에 있다", () => {
    const { container } = render(<Home />);

    expect(screen.getByRole("heading", { name: "끓어 넘침 알리미" })).toBeTruthy();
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
