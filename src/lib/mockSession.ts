// 110초 길이의 모의 세션 데이터 생성기.
// 1초마다 한 줄씩 로그·차트를 채우기 위한 값이며, 실제 추론 결과가 아니다.
// 값의 출처: 설계서 §3.3 상태표(위험도 범위)와 §4.3 모의 세션 구간,
// 11/28 사용자 요청으로 추가한 S4(물 증발·눌어붙음·탄화) 단계.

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

export const EVIDENCE_BY_STATE: Record<StateCode, Evidence> = {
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
  // 물이 거의 다 졸아 바닥이 드러나고 검게 변한 상태. 기포가 사라지고 연기가 남는다.
  S4: {
    bubbles: { size: "none", density: "none" },
    surface: "still",
    foamHeight: "none",
    steam: "thin",
    smoke: { present: true, color: "gray" },
    potBottom: "blackened",
    spill: { present: false, location: "none" },
  },
};

// 모의 세션의 캡션은 상태 하나에 한 문장이 아니라, 구간별로 여러 문장을 두고 4초마다 번갈아
// 쓴다(2026-11-29 사용자 요청: 같은 줄이 25초씩 반복되면 기계적으로 읽힌다). 문장에는 픽셀
// 비율 같은 수치를 넣지 않고, 냄비를 보며 말하듯 보이는 상황만 적는다.
export const CAPTION_KO_BY_STATE: Record<StateCode, string> = {
  S0: "물 표면이 잔잔하고 기포가 보이지 않습니다. 아직 끓기 전이라 그대로 두어도 됩니다.",
  S1: "바닥에서 작은 기포가 하나둘 올라오기 시작했습니다. 표면은 아직 조용한 편입니다.",
  S2: "물이 팔팔 끓습니다. 큰 기포가 터지고 수면이 요동치며 김이 올라옵니다.",
  S3: "흰 거품이 냄비 테두리까지 차올랐습니다. 넘치기 전에 불을 줄여 주세요.",
  S4: "물기가 거의 다 졸아 냄비 바닥이 드러났습니다. 눌어붙은 자리에서 연기가 피어오릅니다.",
};

export const CAPTION_EN_BY_STATE: Record<StateCode, string> = {
  S0: "The water surface is still with no bubbles. It has not started boiling yet, so it can be left alone.",
  S1: "Small bubbles are starting to rise from the bottom. The surface is still fairly calm.",
  S2: "The water is at a rolling boil: large bubbles burst, the surface churns, and steam rises.",
  S3: "White foam has climbed to the rim of the pot. Turn the heat down before it spills.",
  S4: "Almost all the water has boiled off and the bottom is exposed. Smoke is rising from burned residue.",
};

export const PROBS_BY_STATE: Record<StateCode, Record<StateCode, number>> = {
  S0: { S0: 0.86, S1: 0.11, S2: 0.02, S3: 0.0, S4: 0.01 },
  S1: { S0: 0.1, S1: 0.72, S2: 0.15, S3: 0.02, S4: 0.01 },
  S2: { S0: 0.01, S1: 0.15, S2: 0.78, S3: 0.04, S4: 0.02 },
  S3: { S0: 0.0, S1: 0.02, S2: 0.13, S3: 0.77, S4: 0.08 },
  S4: { S0: 0.0, S1: 0.0, S2: 0.03, S3: 0.1, S4: 0.87 },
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

/**
 * 모의 세션의 관찰 문장. 구간별 문장 목록에서 `captionRotateSec`마다 다음 문장으로 넘어간다.
 * 같은 줄이 한 구간 내내 반복되지 않게 하려는 것이고, 값은 config.ts의 MOCK_SESSION에만 있다.
 */
export function mockCaptionTextAt(t: number): { ko: string; en: string } {
  const seconds = clamp(t, 0, MOCK_SESSION.durationSec);
  const segments = MOCK_SESSION.segments;
  const segment =
    segments.find((s) => seconds >= s.from && seconds < s.to) ?? segments[segments.length - 1];
  const index =
    Math.floor((seconds - segment.from) / MOCK_SESSION.captionRotateSec) %
    segment.captionsKo.length;
  return {
    ko: segment.captionsKo[index],
    en: segment.captionsEn[index] ?? segment.captionsKo[index],
  };
}

/** 상태 하나에 대한 1초 틱. 모의 세션과 샘플 타임라인이 같은 표를 쓴다. */
export interface FrameOptions {
  /** 위험도 중심값. 없으면 상태별 기본 중심값(MOCK_RISK_CENTER)을 쓴다. */
  riskCenter?: number;
  /** 상태 기본 문장을 덮어쓸 때. */
  captionKo?: string;
  captionEn?: string;
  /** 상태 기본 근거를 덮어쓸 때(구간마다 보이는 것이 다를 수 있다). */
  evidence?: Evidence;
  /** 로그 id 접두어. 세션 종류별로 구분한다. */
  idPrefix?: string;
  source?: SessionLog["source"];
}

/** 상태 → 캡션·판정 한 묶음. 모의 세션과 샘플 모의 판정이 공유한다. */
export function buildFrameForState(t: number, state: StateCode, options: FrameOptions = {}) {
  const center = options.riskCenter ?? MOCK_RISK_CENTER[state];
  const jitter = (noise(t, 7) * 2 - 1) * MOCK_RISK_JITTER;
  const risk = Math.round(clamp(center + jitter, 0, 100));

  const caption: Caption = {
    t,
    stateHint: state,
    evidence: options.evidence ?? EVIDENCE_BY_STATE[state],
    captionKo: options.captionKo ?? CAPTION_KO_BY_STATE[state],
    captionEn: options.captionEn ?? CAPTION_EN_BY_STATE[state],
    confidence: mockConfidenceAt(t),
    // 모의·샘플 타임라인은 냄비(조리 용기) 안을 비추는 장면이다. S0도 '잔잔한 물'이지 미탐지가 아니다.
    potPresent: true,
  };

  const judgement: Judgement = {
    t,
    state,
    risk,
    probs: PROBS_BY_STATE[state],
    hold: false,
    potPresent: true,
  };

  return {
    caption,
    judgement,
    point: { t, risk } as RiskPoint,
    log: {
      id: `${options.idPrefix ?? "mock"}-${t}`,
      t,
      state,
      stateHint: caption.stateHint,
      risk,
      probs: judgement.probs,
      confidence: caption.confidence,
      captionKo: caption.captionKo,
      captionEn: caption.captionEn,
      evidence: caption.evidence,
      potPresent: true,
      hold: judgement.hold,
      captionLatencyMs: mockLatencyAt(t),
      source: options.source ?? "mock",
    } satisfies SessionLog,
  };
}

export function mockCaptionAt(t: number): Caption {
  const state = stateAt(t);
  const text = mockCaptionTextAt(t);
  return {
    t,
    stateHint: state,
    evidence: EVIDENCE_BY_STATE[state],
    captionEn: text.en,
    captionKo: text.ko,
    confidence: mockConfidenceAt(t),
    potPresent: true,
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
    potPresent: true,
  };
}

export interface MockFrame {
  log: SessionLog;
  point: RiskPoint;
  judgement: Judgement;
  caption: Caption;
}

/** 1초 틱에서 store에 밀어 넣을 한 묶음. 캡션은 구간별 관찰 문장을 번갈아 쓴다. */
export function buildMockFrame(t: number): MockFrame {
  const state = stateAt(t);
  const text = mockCaptionTextAt(t);
  return buildFrameForState(t, state, { captionKo: text.ko, captionEn: text.en });
}

/** 0~110초 전체를 미리 만들어 두고 싶을 때(테스트·내보내기 확인용). */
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
