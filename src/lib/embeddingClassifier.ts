// 의미 임베딩 판정(설계서 §3.4 (D)(E), §3.6).
// VLM이 만든 캡션 문장의 임베딩과 5개 상태 프로토타입 문장의 임베딩을 코사인 유사도로 비교하고,
// softmax(sim / τ)로 S0~S4 확률 분포를 만든 뒤 최종 상태와 위험도를 정한다.
//
// 왜 문장 임베딩인가: 픽셀 값은 조명·카메라·각도가 바뀌면 좌표가 통째로 이동하지만,
// 캡션 문장은 그 변화를 흡수하고 상태의 의미만 남긴다. 그래서 카메라가 바뀌어도
// 기준 문장 5개만으로 같은 판정 축을 쓸 수 있다.
//
// 근거 없는 상태 제외(exclude): 이번 프레임의 VLM 근거가 뒷받침하지 않는 상태는 후보에서 빼고
// 남은 상태로 확률을 다시 만든다. 지금은 S4 하나만 쓴다 — 예를 들어 VLM이 `smoke.present=false`,
// `potBottom="normal"`이라고 적었는데 "냄비 안에 크림이 부어지고 있습니다" 같은 잔잔한 캡션의 문장
// 임베딩만 S4와 가까워 1위가 되는 일이 있었다(2026-12-01 사용자 지적). 근거가 없는데 문장 모양만
// 비슷해 탄화 경보를 띄우지 않도록, 제외한 뒤의 1위로 판정하고 근거 줄에 제외 사실을 남긴다.
//
// 판정 보류(hold): VLM이 말한 state_hint와 임베딩 최상위 상태가 다르면 uncertain으로 표시하고
// 두 후보의 근거(5개 상태 유사도·확률)를 화면에 함께 보여 준다.
//  - 두 후보 중 하나라도 위험 단계(S3·S4)면 화면 상태를 위험한 쪽으로 올린다. 소리로 경고를
//    못 듣는 사용자를 위한 알람이므로, 어긋난 순간에 위험을 낮춰 보이지 않는다.
//  - 위험도도 두 후보 중 위험한 쪽보다 낮추지 않는다.
//  - 둘 다 위험 단계가 아니면 설계서 §3.6의 상한(holdRiskCap)을 적용한다.

import {
  EMBEDDING,
  EMBEDDING_RISK_WEIGHTS,
  PROTOTYPES,
  SOFTMAX_TAU,
  STATE_ORDER,
} from "./config";
import type { StateCode } from "./types";
import { clamp } from "./util";
import { requestEmbeddings, type EmbeddingConfig } from "./embeddingClient";

export type PrototypeVectors = Record<StateCode, number[]>;

export interface EmbeddingClassification {
  /** 화면에 표시할 상태(보통 임베딩 최상위, 판정 보류에서 위험한 후보가 있으면 그쪽) */
  state: StateCode;
  /** 임베딩 최상위 상태(판정 보류일 때 표시 상태와 다를 수 있다) */
  top: StateCode;
  /** 5개 상태별 코사인 유사도(-1~1) */
  similarities: Record<StateCode, number>;
  /** 5개 상태별 softmax 확률(합 1) */
  probs: Record<StateCode, number>;
  /** 위험도 0~100 */
  risk: number;
  /** 최상위 확률(0~1) */
  confidence: number;
  /** VLM state_hint와 다르면 true(판정 보류) */
  hold: boolean;
  /** 화면·로그에 남기는 한 줄 근거 */
  basis: string;
}

export interface ClassificationExclusion {
  /** 후보에서 뺄 상태(지금은 S4 하나) */
  states: StateCode[];
  /** 근거 줄에 붙이는 짧은 사유(예: "연기 없음·냄비 바닥 정상이라 탄화 근거가 없음") */
  reason: string;
}

export interface ClassifyOptions {
  /** VLM이 말한 상태 힌트 */
  hint?: StateCode;
  /**
   * 이번 프레임의 VLM 근거가 뒷받침하지 않아 후보에서 뺄 상태.
   * 뺀 상태의 확률은 0으로 두고 남은 상태로 softmax를 다시 만든다(확률 합은 그대로 1).
   */
  exclude?: ClassificationExclusion;
  /** softmax 온도(기본: config.SOFTMAX_TAU) */
  tau?: number;
  /** 상태별 위험도 가중치(기본: config.EMBEDDING_RISK_WEIGHTS) */
  weights?: Record<StateCode, number>;
  /** 판정 보류 시 위험도 상한(기본: config.EMBEDDING.holdRiskCap) */
  holdRiskCap?: number;
}

/** 두 벡터의 코사인 유사도. 0벡터는 0으로 둔다(예외를 던지지 않는다). */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return clamp(dot / (Math.sqrt(na) * Math.sqrt(nb)), -1, 1);
}

/** softmax(values / tau). 최댓값을 빼 오버플로를 막는다. */
export function softmax(values: number[], tau: number): number[] {
  if (values.length === 0) return [];
  const safeTau = tau > 0 ? tau : SOFTMAX_TAU;
  const scaled = values.map((value) => value / safeTau);
  const max = Math.max(...scaled);
  const exps = scaled.map((value) => Math.exp(value - max));
  const sum = exps.reduce((total, value) => total + value, 0);
  if (sum === 0) return values.map(() => 1 / values.length);
  return exps.map((value) => value / sum);
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

function isDanger(state: StateCode): boolean {
  return state === "S3" || state === "S4";
}

/**
 * 캡션 임베딩 → 상태·확률·위험도.
 * prototypes는 5개 상태(StateCode) 전부를 가져야 한다.
 */
export function classifyCaption(
  captionVector: number[],
  prototypes: PrototypeVectors,
  options: ClassifyOptions = {},
): EmbeddingClassification {
  const similarities = {} as Record<StateCode, number>;
  for (const code of STATE_ORDER) {
    similarities[code] = round(cosineSimilarity(captionVector, prototypes[code]), 4);
  }

  // VLM 근거가 뒷받침하지 않는 상태는 후보에서 뺀다(전부 빼는 요청은 무시한다).
  const requested = (options.exclude?.states ?? []).filter((code) => STATE_ORDER.includes(code));
  const excluded =
    requested.length > 0 && requested.length < STATE_ORDER.length ? requested : [];
  const candidates =
    excluded.length > 0 ? STATE_ORDER.filter((code) => !excluded.includes(code)) : STATE_ORDER;
  // 제외하기 전 1위 — 근거 줄에 "무엇을 왜 뺐는지" 남기려고 따로 잰다.
  const rankBefore = [...STATE_ORDER].sort((a, b) => similarities[b] - similarities[a])[0];
  const excludedTop = excluded.includes(rankBefore) ? rankBefore : null;

  const tau = options.tau ?? SOFTMAX_TAU;
  const rawProbs = softmax(
    candidates.map((code) => similarities[code]),
    tau,
  );
  const probs = {} as Record<StateCode, number>;
  STATE_ORDER.forEach((code) => {
    probs[code] = 0;
  });
  candidates.forEach((code, index) => {
    probs[code] = round(rawProbs[index], 4);
  });
  const top = topState(probs);
  let state: StateCode = top;
  // 반올림 오차는 최상위 상태에 흡수시켜 합을 1로 맞춘다.
  const others = STATE_ORDER.filter((code) => code !== state).reduce(
    (total, code) => total + probs[code],
    0,
  );
  probs[state] = round(1 - others, 4);

  const weights = options.weights ?? EMBEDDING_RISK_WEIGHTS;
  const base = STATE_ORDER.reduce((total, code) => total + weights[code] * probs[code], 0);
  let risk = Math.round(clamp(100 * base, 0, 100));

  const hint = options.hint;
  const hold = hint !== undefined && hint !== top;
  if (hint !== undefined && hold) {
    // 두 경로가 어긋난 순간에도 위험한 쪽을 낮춰 보이지 않는다.
    if (isDanger(hint) && !isDanger(state)) state = hint;
    risk = Math.max(risk, Math.round(clamp(100 * weights[hint], 0, 100)));
    const cap = options.holdRiskCap ?? EMBEDDING.holdRiskCap;
    if (!isDanger(state) && !isDanger(hint)) risk = Math.min(risk, cap);
  }

  // 근거 없는 상태를 빼고 나니 1위가 바뀐 경우, 그 순위 자체를 그 프레임에 대해서는 믿기 어렵다.
  // VLM이 근거와 함께 적은 힌트가 후보에 남아 있으면 화면 표시는 그 힌트로 둔다
  // (힌트가 위험 단계면 위 규칙이 이미 그쪽으로 올려 두었다).
  if (excludedTop && hint !== undefined && !excluded.includes(hint) && !isDanger(state)) {
    state = hint;
  }

  const top2 = [...candidates].sort((a, b) => probs[b] - probs[a]).slice(0, 2);
  const second = top2.length > 1 ? `${top2[1]} ${(probs[top2[1]] * 100).toFixed(0)}%` : null;
  let basis = hold
    ? `VLM 힌트 ${hint}와 임베딩 최상위 ${top}가 달라 판정 보류 · 표시는 ${
        isDanger(hint) || isDanger(top) ? "위험한 쪽 " : ""
      }${state}${second ? ` · 근접 2위 ${second}` : ""}`
    : `임베딩 최상위 ${top} ${(probs[top] * 100).toFixed(0)}%(유사도 ${similarities[top].toFixed(3)})${
        second ? ` · 2위 ${second}` : ""
      }`;
  if (excludedTop && options.exclude) {
    const kept = hint !== undefined && !excluded.includes(hint) ? `, 표시는 VLM 판정 ${hint}` : "";
    basis += ` · 근거 없는 ${excludedTop} 제외(${options.exclude.reason}${kept})`;
  }

  return {
    state,
    top,
    similarities,
    probs,
    risk,
    confidence: round(probs[top], 3),
    hold,
    basis,
  };
}

/** 상태 코드에 해당하는 대표 프로토타입 문장(config.PROTOTYPES의 ko). */
export function prototypeTextFor(code: StateCode): string {
  const found = PROTOTYPES.find((item) => item.key === code);
  if (!found) throw new Error(`상태 ${code}의 프로토타입 문장이 없습니다.`);
  return found.ko;
}

/** 상태 코드에 해당하는 의미 임베딩용 변형 문장들(없으면 대표 문장 하나). */
export function prototypeTextsFor(code: StateCode): string[] {
  const found = PROTOTYPES.find((item) => item.key === code);
  if (!found) throw new Error(`상태 ${code}의 프로토타입 문장이 없습니다.`);
  const variants = found.koVariants?.filter((text) => text.trim().length > 0) ?? [];
  return variants.length > 0 ? variants : [found.ko];
}

/** 문장 임베딩들을 평균 낸 뒤 단위 길이로 정규화한다(코사인 유사도의 센트로이드). */
export function centroid(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dim = vectors[0].length;
  const sum = new Array(dim).fill(0);
  for (const vector of vectors) {
    for (let i = 0; i < dim; i += 1) sum[i] += vector[i];
  }
  const norm = Math.sqrt(sum.reduce((total, value) => total + value * value, 0));
  if (norm === 0) return sum;
  return sum.map((value) => value / norm);
}

/** 확률 분포에서 최상위 상태. 화면에서 임베딩 최상위를 따로 보여 줄 때 쓴다. */
export function topState(probs: Record<StateCode, number>): StateCode {
  let best: StateCode = STATE_ORDER[0];
  for (const code of STATE_ORDER) {
    if (probs[code] > probs[best]) best = code;
  }
  return best;
}

export type EmbeddingRequester = (
  config: EmbeddingConfig,
  texts: string[],
) => Promise<number[][]>;

/**
 * 상태 프로토타입 임베딩 캐시(세션 메모리).
 * 프로토타입 5문장은 세션에서 최초 1회만 임베딩하고, 이후 틱에서는 캡션 1문장만 임베딩한다.
 * 실패한 약속은 캐시에서 지워 다음 틱에 다시 시도한다.
 */
export class PrototypeEmbeddingCache {
  private readonly cache = new Map<string, Promise<PrototypeVectors>>();

  constructor(private readonly request: EmbeddingRequester = requestEmbeddings) {}

  private keyOf(config: EmbeddingConfig): string {
    return `${config.provider}:${config.model}`;
  }

  /** 이미 캐시에 있는지(테스트·화면 표시용) */
  has(config: EmbeddingConfig): boolean {
    return this.cache.has(this.keyOf(config));
  }

  clear() {
    this.cache.clear();
  }

  get(config: EmbeddingConfig): Promise<PrototypeVectors> {
    const key = this.keyOf(config);
    const existing = this.cache.get(key);
    if (existing) return existing;

    // 상태별 변형 문장을 한 번에 임베딩하고, 상태마다 평균(센트로이드)을 만든다.
    const groups = STATE_ORDER.map((code) => ({ code, texts: prototypeTextsFor(code) }));
    const texts = groups.flatMap((group) => group.texts);
    const promise = this.request(config, texts)
      .then((vectors) => {
        if (vectors.length !== texts.length) {
          throw new Error(`프로토타입 임베딩 개수가 다릅니다(${vectors.length}/${texts.length}).`);
        }
        const map = {} as PrototypeVectors;
        let offset = 0;
        for (const group of groups) {
          map[group.code] = centroid(vectors.slice(offset, offset + group.texts.length));
          offset += group.texts.length;
        }
        return map;
      })
      .catch((error: unknown) => {
        this.cache.delete(key);
        throw error;
      });

    this.cache.set(key, promise);
    return promise;
  }
}
