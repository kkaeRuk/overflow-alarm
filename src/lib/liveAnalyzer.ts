// 오프라인 휴리스틱 분석기. API 키 없이, 브라우저 안에서만 ROI 픽셀을 보고
// S0~S4 상태·위험도·한국어 캡션을 만든다. 실제 VLM이 아니라 경험 규칙이므로
// 화면에는 항상 "휴리스틱"이라고 밝힌다(정확도는 아직 측정하지 않았다).
//
// 계산하는 값(1초 간격 ROI 크롭 기준):
// - motion  : 직전 분석 프레임과의 평균 밝기 차이 / 255 (표면이 얼마나 요동치는가)
// - bright  : 밝기 ≥ brightLum(205) 픽셀 비율 (흰 거품·김·반사)
// - dark    : 밝기 ≤ darkLum(55) 픽셀 비율 (탄 자리·그늘)
// - meanLum : 평균 밝기 (거의 검은 화면인지 확인)
// 임계값은 config.ts의 HEURISTIC 한 곳에서만 온다.

import {
  HEURISTIC,
  HEURISTIC_CONFIDENCE,
  HEURISTIC_RISK,
  HYSTERESIS_SEC,
  MOCK_RISK_CENTER,
  STATE_ORDER,
} from "./config";
import { EVIDENCE_BY_STATE } from "./mockSession";
import type { Evidence, StateCode } from "./types";
import { clamp } from "./util";

/** ImageData와 같은 모양이면 된다(테스트에서 평범한 객체를 넣을 수 있게). */
export interface ImageLike {
  data: Uint8ClampedArray | Uint8Array | number[];
  width: number;
  height: number;
}

export interface LiveMetrics {
  /** 평균 밝기 0~255 */
  meanLum: number;
  /** 밝은(흰 거품·김) 픽셀 비율 0~1 */
  bright: number;
  /** 어두운(탄 자리·그늘) 픽셀 비율 0~1 */
  dark: number;
  /** 직전 분석 프레임 대비 평균 밝기 차이 / 255 */
  motion: number;
  /** 밝기가 크게 바뀐 픽셀 비율(기포가 터지는 느낌) */
  flicker: number;
}

export interface LiveAnalysis {
  state: StateCode;
  risk: number;
  confidence: number;
  probs: Record<StateCode, number>;
  evidence: Evidence;
  captionKo: string;
  captionEn: string;
  metrics: LiveMetrics;
  /** 판정을 이끈 한 줄 근거(로그 펼침에 그대로 보여 준다) */
  basis: string;
  /** VLM 힌트와 임베딩 판정이 달라 '판정 보류'인 순간(휴리스틱은 항상 false) */
  hold: boolean;
  /** 임베딩 판정일 때: VLM이 말한 상태 힌트 */
  hint?: StateCode;
  /** 임베딩 판정일 때: 확률 최상위 상태(판정 보류면 state와 다를 수 있다) */
  embeddingTop?: StateCode;
  /** 임베딩 판정일 때: 5개 상태별 코사인 유사도 */
  similarities?: Record<StateCode, number>;
}

function emptyProbs(): Record<StateCode, number> {
  return { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 };
}

/** 상태 하나에 신뢰도만큼 확률을 주고, 나머지는 이웃 단계에 나눠 준다(합 1). */
export function probsFromState(state: StateCode, confidence: number): Record<StateCode, number> {
  const conf = clamp(confidence, 0, 0.99);
  const probs = emptyProbs();
  probs[state] = conf;

  const index = STATE_ORDER.indexOf(state);
  const others = STATE_ORDER.filter((code) => code !== state);
  const weights = others.map((code) => {
    const distance = Math.abs(STATE_ORDER.indexOf(code) - index);
    if (distance === 1) return 0.6;
    if (distance === 2) return 0.25;
    return 0.1;
  });
  const sum = weights.reduce((total, weight) => total + weight, 0);
  others.forEach((code, i) => {
    probs[code] = Number((((1 - conf) * weights[i]) / sum).toFixed(4));
  });

  // 반올림 오차는 대표 상태에 흡수시켜 합을 1로 맞춘다.
  const othersSum = others.reduce((total, code) => total + probs[code], 0);
  probs[state] = Number((1 - othersSum).toFixed(4));
  return probs;
}

/** 두 프레임(회색조)의 차이를 이용해 지표를 계산한다. prev가 없으면 motion·flicker는 0. */
export function computeMetrics(
  image: ImageLike,
  prevGray: Uint8ClampedArray | null,
): { metrics: LiveMetrics; gray: Uint8ClampedArray } {
  const pixels = Math.max(0, Math.floor(image.data.length / 4));
  const gray = new Uint8ClampedArray(pixels);

  let sum = 0;
  let brightCount = 0;
  let darkCount = 0;
  let diffSum = 0;
  let flickerCount = 0;

  const compare = prevGray && prevGray.length === pixels ? prevGray : null;

  for (let i = 0; i < pixels; i += 1) {
    const r = image.data[i * 4];
    const g = image.data[i * 4 + 1];
    const b = image.data[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    sum += lum;
    if (lum >= HEURISTIC.brightLum) brightCount += 1;
    if (lum <= HEURISTIC.darkLum) darkCount += 1;

    if (compare) {
      const diff = Math.abs(lum - compare[i]);
      diffSum += diff;
      if (diff > 24) flickerCount += 1;
    }
  }

  const metrics: LiveMetrics = {
    meanLum: pixels ? sum / pixels : 0,
    bright: pixels ? brightCount / pixels : 0,
    dark: pixels ? darkCount / pixels : 0,
    motion: compare && pixels ? diffSum / (pixels * 255) : 0,
    flicker: compare && pixels ? flickerCount / pixels : 0,
  };

  return { metrics, gray };
}

const percent1 = (value: number) => `${(value * 100).toFixed(1)}%`;
const percent0 = (value: number) => `${Math.round(value * 100)}%`;

/** 지표 → 근거 필드. VLM 없이도 로그 펼침에 무엇을 봤는지 남기기 위함이다. */
export function evidenceFromMetrics(metrics: LiveMetrics, state: StateCode): Evidence {
  const base = EVIDENCE_BY_STATE[state];
  const foamHeight: Evidence["foamHeight"] =
    metrics.bright >= 0.25
      ? "near_rim"
      : metrics.bright >= 0.15
        ? "mid"
        : metrics.bright >= 0.06
          ? "low"
          : "none";
  const surface: Evidence["surface"] =
    state === "S3" && metrics.bright >= 0.25
      ? "rising"
      : metrics.motion >= 0.08
        ? "rolling"
        : metrics.motion >= HEURISTIC.motionBoil
          ? "rolling"
          : metrics.motion >= HEURISTIC.motionStill
            ? "gentle"
            : "still";
  const density: Evidence["bubbles"]["density"] =
    metrics.flicker >= 0.35 ? "dense" : metrics.flicker >= 0.08 ? "sparse" : "none";

  return {
    ...base,
    bubbles: {
      size: density === "none" ? "none" : metrics.flicker >= 0.35 ? "large" : "small",
      density,
    },
    surface,
    foamHeight,
    steam: metrics.bright >= 0.15 ? "plume" : metrics.bright >= 0.06 ? "thin" : "none",
    smoke:
      state === "S4" && metrics.dark >= HEURISTIC.charDark
        ? { present: true, color: "gray" }
        : { present: false, color: "none" },
    potBottom:
      metrics.dark >= HEURISTIC.charDark
        ? "blackened"
        : metrics.dark >= 0.2
          ? "darkening"
          : "normal",
    spill:
      foamHeight === "near_rim"
        ? { present: true, location: "rim" }
        : { present: false, location: "none" },
  };
}

function captionFor(state: StateCode, metrics: LiveMetrics): { ko: string; en: string } {
  const motion = percent1(metrics.motion);
  const bright = percent0(metrics.bright);
  const dark = percent0(metrics.dark);
  switch (state) {
    case "S0":
      return {
        ko: `ROI 안 움직임이 ${motion}로 거의 없고 밝은 거품도 보이지 않습니다. 잔잔한 상태로 봅니다.`,
        en: `The ROI barely moves (${motion}) and no bright bubbles are visible, so the water looks still.`,
      };
    case "S1":
      return {
        ko: `작은 움직임(${motion})과 밝은 부분(${bright})이 드문드문 보입니다. 예열 단계로 봅니다.`,
        en: `Small movement (${motion}) and a few bright patches (${bright}) appear, so the pot looks like it is heating up.`,
      };
    case "S2":
      return {
        ko: `표면 움직임이 ${motion}로 크고 밝은 기포가 ${bright} 보입니다. 팔팔 끓는 상태로 봅니다.`,
        en: `Surface movement is high (${motion}) with bright bubbles (${bright}), so the water looks at a rolling boil.`,
      };
    case "S3":
      return {
        ko: `밝은 거품이 ROI의 ${bright}까지 차올랐고 움직임도 큽니다(${motion}). 넘칠 수 있으니 불을 줄이세요.`,
        en: `Bright foam fills ${bright} of the ROI with strong movement (${motion}), so it may overflow; turn the heat down.`,
      };
    case "S4":
      return {
        ko: `ROI의 ${dark}가 검게 어둡고 밝은 기포가 ${bright}로 거의 없습니다. 탄화·연기로 보입니다. 불을 끄세요.`,
        en: `About ${dark} of the ROI is dark with almost no bright bubbles (${bright}), which suggests charring or smoke; turn the heat off.`,
      };
  }
}

/**
 * 휴리스틱 분석기. 프레임을 순서대로 넣으면 지표 EMA·밝기 최고값·히스테리시스 래치를
 * 스스로 관리한다. 1초에 한 번 호출하는 것을 전제로 한다(config.HEURISTIC.tickMs).
 */
export class HeuristicAnalyzer {
  private prevGray: Uint8ClampedArray | null = null;
  private ema: LiveMetrics | null = null;
  private prevBright: number | null = null;
  private peakBright = 0;
  private current: StateCode = "S0";
  private candidate: StateCode = "S0";
  private candidateTicks = 0;

  reset() {
    this.prevGray = null;
    this.ema = null;
    this.prevBright = null;
    this.peakBright = 0;
    this.current = "S0";
    this.candidate = "S0";
    this.candidateTicks = 0;
  }

  /** 지금 래치가 잡고 있는 상태(표시용). */
  get latchedState(): StateCode {
    return this.current;
  }

  analyze(image: ImageLike): LiveAnalysis {
    const { metrics, gray } = computeMetrics(image, this.prevGray);
    this.prevGray = gray;

    const alpha = HEURISTIC.emaAlpha;
    this.ema = this.ema
      ? {
          meanLum: this.ema.meanLum + alpha * (metrics.meanLum - this.ema.meanLum),
          bright: this.ema.bright + alpha * (metrics.bright - this.ema.bright),
          dark: this.ema.dark + alpha * (metrics.dark - this.ema.dark),
          motion: this.ema.motion + alpha * (metrics.motion - this.ema.motion),
          flicker: this.ema.flicker + alpha * (metrics.flicker - this.ema.flicker),
        }
      : metrics;
    const smoothed = this.ema!;

    const brightTrend = this.prevBright === null ? 0 : metrics.bright - this.prevBright;
    this.prevBright = metrics.bright;
    this.peakBright = Math.max(metrics.bright, this.peakBright * HEURISTIC.peakBrightDecay);

    const { raw, basis, nearBlack } = decideState(smoothed, brightTrend, this.peakBright);
    const state = nearBlack ? "S0" : this.latch(raw);
    const metricsOut = { ...metrics, ...smoothed };

    const caption = nearBlack
      ? {
          ko: "ROI가 거의 검습니다. 카메라가 가려졌거나 조명이 꺼진 것 같습니다. 냄비가 보이게 맞춰 주세요.",
          en: "The ROI is almost black. The camera may be covered or the light is off.",
        }
      : captionFor(state, metricsOut);

    const confidence = nearBlack
      ? 0.5
      : clamp(
          HEURISTIC_CONFIDENCE[state] + marginBonus(state, smoothed, brightTrend),
          0.3,
          HEURISTIC.confidenceCap,
        );

    return {
      state,
      risk: riskFor(state, smoothed),
      confidence: Number(confidence.toFixed(2)),
      probs: probsFromState(state, confidence),
      evidence: evidenceFromMetrics(metricsOut, state),
      captionKo: caption.ko,
      captionEn: caption.en,
      hold: false,
      metrics: {
        meanLum: Number(metricsOut.meanLum.toFixed(1)),
        bright: Number(metricsOut.bright.toFixed(3)),
        dark: Number(metricsOut.dark.toFixed(3)),
        motion: Number(metricsOut.motion.toFixed(4)),
        flicker: Number(metricsOut.flicker.toFixed(3)),
      },
      basis,
    };
  }

  /** 같은 후보가 필요한 횟수만큼 이어질 때만 상태를 바꾼다(진입 1.5초 / 해제 3초). */
  private latch(raw: StateCode): StateCode {
    if (raw === this.current) {
      this.candidate = raw;
      this.candidateTicks = 0;
      return this.current;
    }
    if (raw === this.candidate) {
      this.candidateTicks += 1;
    } else {
      this.candidate = raw;
      this.candidateTicks = 1;
    }

    const rising = STATE_ORDER.indexOf(raw) > STATE_ORDER.indexOf(this.current);
    const neededSec = rising ? HYSTERESIS_SEC.enter : HYSTERESIS_SEC.exit;
    const neededTicks = Math.max(1, Math.ceil(neededSec / (HEURISTIC.tickMs / 1000)));

    if (this.candidateTicks >= neededTicks) {
      this.current = raw;
      this.candidateTicks = 0;
    }
    return this.current;
  }
}

function decideState(
  metrics: LiveMetrics,
  brightTrend: number,
  peakBright: number,
): { raw: StateCode; basis: string; nearBlack: boolean } {
  if (metrics.meanLum <= HEURISTIC.nearBlackLum) {
    return { raw: "S0", basis: "ROI 평균 밝기가 거의 0입니다(카메라 가림 의심)", nearBlack: true };
  }

  if (
    metrics.dark >= HEURISTIC.charDark &&
    metrics.bright <= HEURISTIC.charBrightMax &&
    metrics.motion <= HEURISTIC.charMotionMax &&
    peakBright >= HEURISTIC.peakBrightMin
  ) {
    return {
      raw: "S4",
      basis: `어두운 픽셀 ${percent0(metrics.dark)} · 밝은 기포 ${percent0(metrics.bright)} · 움직임 ${percent1(metrics.motion)} — 물이 졸아 바닥이 드러난 상태`,
      nearBlack: false,
    };
  }

  const foamHigh = metrics.bright >= HEURISTIC.foamHigh && metrics.motion >= HEURISTIC.motionBoil;
  const foamRising =
    metrics.bright >= HEURISTIC.foamVisible && brightTrend >= HEURISTIC.foamRiseTrend;
  if (foamHigh || foamRising) {
    return {
      raw: "S3",
      basis: foamHigh
        ? `밝은 거품 ${percent0(metrics.bright)}가 ROI를 크게 덮고 움직임 ${percent1(metrics.motion)} — 넘침 위험`
        : `밝은 거품이 1초에 ${percent0(brightTrend)}p 늘었습니다(현재 ${percent0(metrics.bright)}) — 거품이 차오르는 중`,
      nearBlack: false,
    };
  }

  if (metrics.motion >= HEURISTIC.motionBoil) {
    return {
      raw: "S2",
      basis: `표면 움직임 ${percent1(metrics.motion)}로 큼 — 팔팔 끓는 상태`,
      nearBlack: false,
    };
  }

  if (metrics.motion >= HEURISTIC.motionStill || metrics.bright >= HEURISTIC.foamVisible) {
    return {
      raw: "S1",
      basis: `움직임 ${percent1(metrics.motion)} · 밝은 부분 ${percent0(metrics.bright)} — 예열 단계`,
      nearBlack: false,
    };
  }

  return {
    raw: "S0",
    basis: `움직임 ${percent1(metrics.motion)} · 밝은 부분 ${percent0(metrics.bright)} — 잔잔한 상태`,
    nearBlack: false,
  };
}

function marginBonus(state: StateCode, metrics: LiveMetrics, brightTrend: number): number {
  switch (state) {
    case "S0":
      return clamp((HEURISTIC.motionStill - metrics.motion) / HEURISTIC.motionStill, 0, 1) * 0.1;
    case "S1":
      return 0.05;
    case "S2":
      return clamp(metrics.motion / 0.15, 0, 1) * 0.15;
    case "S3":
      return clamp((metrics.bright - HEURISTIC.foamHigh + brightTrend) / 0.2, 0, 1) * 0.1;
    case "S4":
      return clamp((metrics.dark - HEURISTIC.charDark) / 0.3, 0, 1) * 0.15;
  }
}

function riskFor(state: StateCode, metrics: LiveMetrics): number {
  const base = HEURISTIC_RISK[state];
  if (state !== "S2") return base;
  // 끓는 정도에 따라 52~72 사이에서 움직인다(모의 세션 위험도 범위 45~70과 겹치게).
  const intensity = clamp(metrics.motion / 0.12, 0, 1);
  return Math.round(clamp(52 + intensity * 20, 45, MOCK_RISK_CENTER.S2 + 15));
}

/** 상태 하나와 지표만으로 로그·차트에 넣을 판정·캡션을 만든다. */
export function analysisToFrames(analysis: LiveAnalysis, t: number) {
  return {
    judgement: {
      t,
      state: analysis.state,
      risk: analysis.risk,
      probs: analysis.probs,
      hold: analysis.hold,
      similarities: analysis.similarities,
      hint: analysis.hint,
    },
    caption: {
      t,
      stateHint: analysis.hint ?? analysis.state,
      evidence: analysis.evidence,
      captionKo: analysis.captionKo,
      captionEn: analysis.captionEn,
      confidence: analysis.confidence,
    },
  };
}
