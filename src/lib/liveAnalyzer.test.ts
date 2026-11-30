import { describe, expect, it } from "vitest";

import { HEURISTIC, HYSTERESIS_SEC } from "@/lib/config";
import {
  HeuristicAnalyzer,
  computeMetrics,
  evidenceFromMetrics,
  probsFromState,
  type ImageLike,
} from "@/lib/liveAnalyzer";

const WIDTH = 40;
const HEIGHT = 30;

/** 회색조 값을 그대로 RGB에 넣은 테스트 프레임. f(x, y)가 픽셀 밝기(0~255)를 준다. */
function makeFrame(fill: number | ((x: number, y: number) => number)): ImageLike {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const value = typeof fill === "number" ? fill : fill(x, y);
      const i = (y * WIDTH + x) * 4;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  return { data, width: WIDTH, height: HEIGHT };
}

/** 세로 띠 하나가 도드라진 프레임. 띠 폭으로 움직임·밝은 비율을 조절한다. */
function bandFrame(startX: number, bandWidth: number, bandValue: number, base = 120): ImageLike {
  return makeFrame((x) => (x >= startX && x < startX + bandWidth ? bandValue : base));
}

/** 같은 장면을 여러 번(띠를 좌우로 흔들어) 넣어 히스테리시스 래치를 통과시킨다. */
function feed(analyzer: HeuristicAnalyzer, frameAt: (i: number) => ImageLike, count: number) {
  let last = analyzer.analyze(frameAt(0));
  for (let i = 1; i < count; i += 1) last = analyzer.analyze(frameAt(i));
  return last;
}

describe("프레임 지표 계산", () => {
  it("밝은 픽셀·어두운 픽셀 비율과 평균 밝기를 센다", () => {
    const image = makeFrame((x) => (x < WIDTH / 2 ? 255 : 0));
    const { metrics } = computeMetrics(image, null);
    expect(metrics.bright).toBeCloseTo(0.5, 2);
    expect(metrics.dark).toBeCloseTo(0.5, 2);
    expect(metrics.meanLum).toBeCloseTo(127.5, 0);
    // 첫 프레임은 비교 대상이 없어 움직임 0
    expect(metrics.motion).toBe(0);
    expect(metrics.flicker).toBe(0);
  });

  it("직전 프레임과의 밝기 차이를 움직임으로 환산한다", () => {
    const before = makeFrame(120);
    const after = makeFrame((x) => (x < 8 ? 150 : 120));
    const { metrics, gray } = computeMetrics(before, null);
    const next = computeMetrics(after, gray);
    // 8칸/40칸 = 20% 픽셀이 30만큼 밝아짐 → 30 * 0.2 / 255
    expect(next.metrics.motion).toBeCloseTo((30 * 0.2) / 255, 4);
    expect(metrics.motion).toBe(0);
  });
});

describe("확률 분포", () => {
  it("대표 상태의 확률이 가장 높고 합이 1이다", () => {
    const probs = probsFromState("S2", 0.7);
    const sum = Object.values(probs).reduce((total, value) => total + value, 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(probs.S2).toBeCloseTo(0.7, 2);
    expect(probs.S1).toBeGreaterThan(probs.S0);
  });
});

describe("오프라인 휴리스틱 판정", () => {
  it("움직임이 거의 없는 화면은 S0(잔잔)으로 본다", () => {
    const analyzer = new HeuristicAnalyzer();
    const analysis = feed(analyzer, () => makeFrame(120), 3);
    expect(analysis.state).toBe("S0");
    expect(analysis.captionKo).toContain("잔잔");
    expect(analysis.confidence).toBeLessThanOrEqual(HEURISTIC.confidenceCap);
  });

  it("작은 움직임은 S1(예열)로 본다", () => {
    const analyzer = new HeuristicAnalyzer();
    // 띠가 4칸 옮겨가며 20만큼 밝기가 바뀜 → motion ≈ 0.016 (끓음 기준 0.02 미만)
    const analysis = feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 10 : 14, 4, 140), 5);
    expect(analysis.state).toBe("S1");
    expect(analysis.captionKo).toContain("예열");
  });

  it("큰 움직임은 S2(팔팔 끓음)로 본다", () => {
    const analyzer = new HeuristicAnalyzer();
    // 20% 픽셀이 70만큼 흔들림 → motion ≈ 0.055
    const analysis = feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 8 : 20, 8, 190), 5);
    expect(analysis.state).toBe("S2");
    expect(analysis.risk).toBeGreaterThanOrEqual(45);
    expect(analysis.captionKo).toContain("팔팔");
  });

  it("밝은 거품이 넓게 덮이면 S3(넘침 위험)로 본다", () => {
    const analyzer = new HeuristicAnalyzer();
    // 30%가 255(흰 거품) + 큰 움직임
    const analysis = feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 4 : 16, 12, 255), 5);
    expect(analysis.state).toBe("S3");
    expect(analysis.evidence.foamHeight).toBe("near_rim");
    expect(analysis.evidence.spill.present).toBe(true);
    expect(analysis.captionKo).toContain("불을 줄이세요");
  });

  it("물이 보이다가 어두워지고 멈추면 S4(탄화 위험)로 본다", () => {
    const analyzer = new HeuristicAnalyzer();
    feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 4 : 16, 12, 255), 4); // 물·거품이 보인 이력
    const analysis = feed(analyzer, () => makeFrame(40), 8); // 바닥이 드러나 검게 변하고 움직임 없음
    expect(analysis.state).toBe("S4");
    expect(analysis.evidence.smoke.present).toBe(true);
    expect(analysis.evidence.potBottom).toBe("blackened");
    expect(analysis.risk).toBeGreaterThanOrEqual(90);
  });

  it("처음부터 어두운 화면은 탄화로 단정하지 않는다", () => {
    const analyzer = new HeuristicAnalyzer();
    const analysis = feed(analyzer, () => makeFrame(40), 6);
    expect(analysis.state).toBe("S0");
  });

  it("거의 검은 화면은 요리 판정 대신 카메라 확인을 안내하고 미탐지로 둔다", () => {
    const analyzer = new HeuristicAnalyzer();
    const analysis = feed(analyzer, () => makeFrame(0), 3);
    expect(analysis.state).toBe("S0");
    expect(analysis.captionKo).toContain("거의 검");
    expect(analysis.potPresent).toBe(false);
    expect(analysis.risk).toBe(0);
    expect(analysis.probs.S0).toBe(0);
  });

  it("화면이 보이면 미탐지가 아니라 5단계 판정으로 둔다", () => {
    const analyzer = new HeuristicAnalyzer();
    const analysis = feed(analyzer, () => makeFrame(120), 2);
    expect(analysis.potPresent).toBe(true);
    expect(analysis.state).toBe("S0");
  });

  it("한 번의 튐으로는 단계를 바꾸지 않는다(히스테리시스)", () => {
    const analyzer = new HeuristicAnalyzer();
    feed(analyzer, () => makeFrame(120), 2); // S0 고정
    // 진입에 필요한 틱 수는 분석 주기가 정한다(1.5초 진입 / 주기). 기본 주기 3초면 한 틱이다.
    const neededTicks = Math.max(1, Math.ceil(HYSTERESIS_SEC.enter / (HEURISTIC.tickMs / 1000)));
    let state = analyzer.analyze(bandFrame(8, 8, 190)).state;
    for (let tick = 1; tick < neededTicks; tick += 1) {
      expect(state).toBe("S0"); // 진입 조건 미충족
      state = analyzer.analyze(bandFrame(20, 8, 190)).state;
    }
    expect(state).toBe("S2"); // 조건을 채운 틱에 진입
  });

  it("reset하면 이전 프레임·상태를 모두 잊는다", () => {
    const analyzer = new HeuristicAnalyzer();
    feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 8 : 20, 8, 190), 5);
    analyzer.reset();
    const analysis = analyzer.analyze(makeFrame(120));
    expect(analysis.state).toBe("S0");
    expect(analysis.metrics.motion).toBe(0);
  });

  it("휴리스틱 캡션은 상황 문장이고, 픽셀 수치는 판정 근거(basis)에 남긴다", () => {
    const analyzer = new HeuristicAnalyzer();
    let analysis = feed(analyzer, () => makeFrame(120), 3);
    for (const caption of [analysis.captionKo, analysis.captionEn]) {
      expect(caption).not.toContain("%");
      expect(caption).not.toContain("ROI");
    }
    // 같은 화면에서 계산한 값은 근거 줄에 그대로 남아 있어야 한다.
    expect(analysis.basis).toContain("%");

    analysis = feed(analyzer, (i) => bandFrame(i % 2 === 0 ? 4 : 16, 12, 255), 6);
    expect(analysis.captionKo).not.toContain("%");
    expect(analysis.basis).toContain("%");
  });

  it("근거 필드는 판정 상태와 맞게 채워진다", () => {
    const evidence = evidenceFromMetrics(
      { meanLum: 80, bright: 0.3, dark: 0.05, motion: 0.06, flicker: 0.4 },
      "S3",
    );
    expect(evidence.foamHeight).toBe("near_rim");
    expect(evidence.surface).toBe("rising");
    expect(evidence.bubbles.density).toBe("dense");
  });
});
