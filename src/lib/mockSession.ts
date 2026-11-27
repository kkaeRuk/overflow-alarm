// 90초 길이의 모의 세션 데이터 생성기.
// 1초마다 한 줄씩 로그·차트를 채우기 위한 값이며, 실제 추론 결과가 아니다.
// 값의 출처: 설계서 §3.3 상태표(위험도 범위)와 §4.3 모의 세션 구간.

import {
  MOCK_CAPTION_LATENCY_MS,
  MOCK_CONFIDENCE,
  MOCK_RISK_CENTER,
  MOCK_RISK_JITTER,
  MOCK_SESSION,
  PROTOTYPES,
} from "./config";
import type {
  Caption,
  Evidence,
  Judgement,
  RiskPoint,
  SessionLog,
  StateCode,
} from "./types";
import { clamp } from "./util";

/** t를 seed로 쓰는 결정적 난수. 리셋하면 같은 모의 세션이 다시 재생된다. */
function noise(seed: number, salt: number): number {
  let a = (seed * 0x9e3779b1 + salt * 0x85ebca6b) >>> 0;
  a = (a + 0x6d2b79f5) >>> 0;
  let x = a;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

const EVIDENCE_BY_STATE: Record<StateCode, Evidence> = {
  S0: {
    bubbles: { size: "none", density: "none" },
    surface: "still",
    foamHeight: "none",
    steam: "none",
    smoke: { present: false, color: "none" },
    potBottom: "normal",
    spill: { present: false, location: "none" },
  },
  S1: {
    bubbles: { size: "small", density: "sparse" },
    surface: "gentle",
    foamHeight: "none",
    steam: "thin",
    smoke: { present: false, color: "none" },
    potBottom: "normal",
    spill: { present: false, location: "none" },
  },
  S2: {
    bubbles: { size: "large", density: "dense" },
    surface: "rolling",
    foamHeight: "low",
    steam: "plume",
    smoke: { present: false, color: "none" },
    potBottom: "normal",
    spill: { present: false, location: "none" },
  },
  S3: {
    bubbles: { size: "large", density: "dense" },
    surface: "rising",
    foamHeight: "near_rim",
    steam: "plume",
    smoke: { present: false, color: "none" },
    potBottom: "normal",
    spill: { present: true, location: "rim" },
  },
};

const CAPTION_KO_BY_STATE: Record<StateCode, string> = {
  S0: "물 표면이 잔잔하고 기포나 수증기가 보이지 않는다.",
  S1: "바닥과 가장자리에서 작은 기포가 드문드문 올라오고 표면은 아직 잔잔하다.",
  S2: "표면 전체에서 큰 기포가 터지고 액면이 요동치며 수증기 기둥이 올라온다.",
  S3: "거품층이 테두리에 가까워지고 액면이 부풀었으며 테두리에 물기가 번져 있다.",
};

const CAPTION_EN_BY_STATE: Record<StateCode, string> = {
  S0: "The water surface is still with no visible bubbles or steam.",
  S1: "Small bubbles rise occasionally from the bottom and edges while the surface stays calm.",
  S2: "Large bubbles burst across the whole surface, the water rolls, and a steam column rises.",
  S3: "Foam has climbed near the rim, the surface is swollen, and liquid wets the edge.",
};

const PROBS_BY_STATE: Record<StateCode, Record<StateCode, number>> = {
  S0: { S0: 0.86, S1: 0.11, S2: 0.03, S3: 0.0 },
  S1: { S0: 0.12, S1: 0.72, S2: 0.16, S3: 0.0 },
  S2: { S0: 0.01, S1: 0.16, S2: 0.79, S3: 0.04 },
  S3: { S0: 0.0, S1: 0.03, S2: 0.2, S3: 0.77 },
};

export function stateAt(t: number): StateCode {
  const seconds = clamp(t, 0, MOCK_SESSION.durationSec);
  for (const segment of MOCK_SESSION.segments) {
    if (seconds >= segment.from && seconds < segment.to) return segment.state;
  }
  return MOCK_SESSION.segments[MOCK_SESSION.segments.length - 1].state;
}

export function mockRiskAt(t: number): number {
  const state = stateAt(t);
  const center = MOCK_RISK_CENTER[state];
  const jitter = (noise(t, 7) * 2 - 1) * MOCK_RISK_JITTER;
  return Math.round(clamp(center + jitter, 0, 100));
}

export function mockConfidenceAt(t: number): number {
  const { min, max } = MOCK_CONFIDENCE;
  return Number((min + noise(t, 13) * (max - min)).toFixed(2));
}

export function mockLatencyAt(t: number): number {
  const { min, max } = MOCK_CAPTION_LATENCY_MS;
  return Math.round(min + noise(t, 29) * (max - min));
}

export function mockCaptionAt(t: number): Caption {
  const state = stateAt(t);
  return {
    t,
    stateHint: state,
    evidence: EVIDENCE_BY_STATE[state],
    captionEn: CAPTION_EN_BY_STATE[state],
    captionKo: CAPTION_KO_BY_STATE[state],
    confidence: mockConfidenceAt(t),
  };
}

export function mockJudgementAt(t: number): Judgement {
  const state = stateAt(t);
  return {
    t,
    state,
    risk: mockRiskAt(t),
    probs: PROBS_BY_STATE[state],
    hold: false,
  };
}

export interface MockFrame {
  log: SessionLog;
  point: RiskPoint;
  judgement: Judgement;
  caption: Caption;
}

/** 1초 틱에서 store에 밀어 넣을 한 묶음. */
export function buildMockFrame(t: number): MockFrame {
  const caption = mockCaptionAt(t);
  const judgement = mockJudgementAt(t);
  return {
    caption,
    judgement,
    point: { t, risk: judgement.risk },
    log: {
      id: `mock-${t}`,
      t,
      state: judgement.state,
      stateHint: caption.stateHint,
      risk: judgement.risk,
      probs: judgement.probs,
      confidence: caption.confidence,
      captionKo: caption.captionKo,
      captionEn: caption.captionEn,
      evidence: caption.evidence,
      hold: judgement.hold,
      captionLatencyMs: mockLatencyAt(t),
      source: "mock",
    },
  };
}

/** 0~90초 전체를 미리 만들어 두고 싶을 때(테스트·내보내기 확인용). */
export function buildMockSession(): MockFrame[] {
  const frames: MockFrame[] = [];
  for (let t = 0; t < MOCK_SESSION.durationSec; t += 1) {
    frames.push(buildMockFrame(t));
  }
  return frames;
}

/** 화면에서 프로토타입 문장을 보여 줄 때 쓰는 조회. */
export function prototypeFor(state: StateCode): { en: string; ko: string } {
  const found = PROTOTYPES.find((p) => p.key === state);
  return found ? { en: found.en, ko: found.ko } : { en: "", ko: "" };
}
