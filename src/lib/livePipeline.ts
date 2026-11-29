// 실시간 분석 파이프라인(설계서 §3.4 (B)~(E)의 앱 쪽 구현).
// 1초마다 최신 ROI 프레임 한 장을 휴리스틱으로 분석해 상태 배지·위험도 차트·캡션 로그에
// 밀어 넣고, VLM 키가 있으면 2.5초 간격으로 같은 크롭을 VLM에 보내 캡션을 받는다.
// 받은 캡션은 의미 임베딩으로 5개 상태 프로토타입과 비교해 최종 판정(상태·위험도·확률)을 만든다.
//   · 임베딩 호출이 실패하면 그 응답에 한해 VLM state_hint로 안전 폴백한다.
//   · VLM 호출이 실패하면 휴리스틱 결과가 그대로 흐르고, 오류는 작은 상태 표시로만 남긴다.

import { HEURISTIC, NO_POT_TEXT, VLM } from "./config";
import {
  PrototypeEmbeddingCache,
  classifyCaption,
  type EmbeddingClassification,
  type EmbeddingRequester,
} from "./embeddingClassifier";
import {
  requestEmbeddings,
  toEmbeddingConfig,
  type EmbeddingConfig,
} from "./embeddingClient";
import { HeuristicAnalyzer, type LiveAnalysis } from "./liveAnalyzer";
import { noPotCaption, noPotProbs } from "./potState";
import type { SampledFrame } from "./frame";
import type { LiveSource, SessionLog } from "./types";
import {
  requestVlm,
  toVlmConfig,
  vlmToJudgement,
  type VlmConfig,
  type VlmJudgement,
} from "./vlmClient";

export type { LiveSource };

export interface LiveEntry {
  /** 세션 경과 초(정수) 또는 영상 재생 위치(초). 로그·차트의 x축이다. */
  t: number;
  analysis: LiveAnalysis;
  source: LiveSource;
  /** VLM 응답 지연(ms). 휴리스틱은 null(브라우저 안 계산). */
  latencyMs: number | null;
  /** 이 항목을 만들면서 생긴 폴백 사유(임베딩 실패 등). 없으면 null. */
  error: string | null;
}

export interface LivePipelineOptions {
  /** 최신 ROI 프레임. 아직 없으면 null. */
  getFrame: () => SampledFrame | null;
  /** 지금 설정의 VLM 구성(키 없음/제공자 없음이면 null). */
  getVlm: () => VlmConfig | null;
  /** 지금 설정의 임베딩 구성. 없으면 null(=임베딩 없이 VLM 힌트만). */
  getEmbedding?: () => EmbeddingConfig | null;
  onEntry: (entry: LiveEntry) => void;
  /** VLM이 실패했을 때(휴리스틱 폴백). 다음 성공 때 null로 지운다. */
  onVlmError?: (message: string | null) => void;
  /** 임베딩이 실패해 VLM 힌트로 폴백했을 때. 다음 성공 때 null로 지운다. */
  onEmbeddingError?: (message: string | null) => void;
  /**
   * 세션 시계 대신 영상 재생 위치를 t로 쓴다(파일·샘플 실시간 분석).
   * null을 돌려주면 세션 시계(파이프라인 시작 후 흐른 초)를 쓴다.
   */
  getVideoSeconds?: () => number | null;
  now?: () => number;
  /** 테스트에서 갈아 끼우기 위한 VLM 호출자. */
  request?: (config: VlmConfig, dataUrl: string) => Promise<VlmJudgement>;
  /** 테스트에서 갈아 끼우기 위한 임베딩 호출자. */
  requestEmbedding?: EmbeddingRequester;
  intervalMs?: number;
  vlmIntervalMs?: number;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export class LivePipeline {
  private readonly analyzer = new HeuristicAnalyzer();
  /** 상태 프로토타입 임베딩은 세션에서 최초 1회만 호출한다. */
  private readonly prototypes: PrototypeEmbeddingCache;
  private readonly now: () => number;
  private readonly request: (config: VlmConfig, dataUrl: string) => Promise<VlmJudgement>;
  private readonly requestEmbedding: EmbeddingRequester;
  private readonly intervalMs: number;
  private readonly vlmIntervalMs: number;

  private timer: number | null = null;
  private startAt: number | null = null;
  private lastVlmAt: number | null = null;
  private vlmInFlight = false;
  private stopped = false;
  /**
   * 마지막 VLM 응답의 pot_present. VLM은 2.5초마다 부르고 휴리스틱은 1초마다 도므로,
   * 미탐지로 판정된 뒤 다음 VLM 응답 전까지의 1초 항목도 같은 결론을 유지한다
   * (안 그러면 책상 장면에서 1초마다 '미탐지 ↔ 안전(잔잔)'이 번갈아 깜박인다).
   */
  private lastPotPresent: boolean | null = null;
  private lastNoPotCaption: { ko: string; en: string } | null = null;

  constructor(private readonly options: LivePipelineOptions) {
    this.now = options.now ?? (() => Date.now());
    this.request =
      options.request ??
      ((config, dataUrl) => requestVlm(config, dataUrl, { timeoutMs: VLM.timeoutMs }));
    this.requestEmbedding =
      options.requestEmbedding ??
      ((config, texts) => requestEmbeddings(config, texts));
    this.prototypes = new PrototypeEmbeddingCache(this.requestEmbedding);
    this.intervalMs = options.intervalMs ?? HEURISTIC.tickMs;
    this.vlmIntervalMs = options.vlmIntervalMs ?? VLM.minIntervalMs;
  }

  /** 주기 실행을 시작한다. 처음 한 장은 바로 분석한다. */
  start() {
    this.stopped = false;
    void this.tick();
    this.timer = window.setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop() {
    this.stopped = true;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 분석기를 처음 상태로 되돌린다(모드를 바꿀 때). */
  reset() {
    this.analyzer.reset();
    this.startAt = null;
    this.lastVlmAt = null;
    this.lastPotPresent = null;
    this.lastNoPotCaption = null;
    this.prototypes.clear();
  }

  /**
   * 분석기 상태만 되돌린다(탐색 바로 재생 위치를 옮겼을 때).
   * 세션 시계는 그대로 두어 차트의 x축이 거꾸로 가지 않게 한다.
   * 직전 프레임과의 차분·히스테리시스 래치를 초기화해, 위치를 건너뛴 순간의
   * 큰 프레임 차이가 '넘침 위험'으로 오탐되지 않게 한다.
   */
  resetAnalyzer() {
    this.analyzer.reset();
    this.lastVlmAt = null;
    this.lastPotPresent = null;
    this.lastNoPotCaption = null;
  }

  /**
   * 한 번 분석한다. VLM은 응답을 기다리지 않고 띄워 두므로(비동기) 1초 주기가 막히지 않는다.
   * VLM 응답은 도착하면 같은 세션일 때만 따로 한 건 더 남긴다.
   */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const frame = this.options.getFrame();
    if (!frame) return;

    const now = this.now();
    const t = this.currentSeconds(now);

    const heuristic = this.analyzer.analyze(frame.imageData);
    if (this.stopped) return;
    // 직전 VLM이 '냄비 없음'이었다면 이 1초 프레임도 미탐지로 이어 간다.
    const analysis =
      this.lastPotPresent === false && this.lastNoPotCaption
        ? mergeNoPotHold(heuristic, this.lastNoPotCaption)
        : heuristic;
    this.options.onEntry({ t, analysis, source: "heuristic", latencyMs: null, error: null });

    const config = this.options.getVlm();
    if (!config) return;
    const due = this.lastVlmAt === null || now - this.lastVlmAt >= this.vlmIntervalMs;
    if (!due || this.vlmInFlight) return;

    this.vlmInFlight = true;
    this.lastVlmAt = now;
    const startedAt = this.now();
    void this.runVlm(config, frame.dataUrl, heuristic, t, startedAt);
  }

  /** t축: 영상 재생 위치를 주면 그 값을, 아니면 파이프라인 시작 후 흐른 초를 쓴다. */
  private currentSeconds(now: number): number {
    const videoSeconds = this.options.getVideoSeconds?.() ?? null;
    if (videoSeconds !== null && Number.isFinite(videoSeconds)) {
      return Math.max(0, Math.round(videoSeconds));
    }
    if (this.startAt === null) this.startAt = now;
    return Math.max(0, Math.round((now - this.startAt) / 1000));
  }

  private async runVlm(
    config: VlmConfig,
    dataUrl: string,
    heuristic: LiveAnalysis,
    t: number,
    startedAt: number,
  ): Promise<void> {
    try {
      const judgement = await this.request(config, dataUrl);
      if (this.stopped) return;
      this.options.onVlmError?.(null);

      // 1초 휴리스틱 항목이 같은 결론을 이어 가도록 마지막 pot_present를 기억한다.
      this.lastPotPresent = judgement.potPresent !== false;
      this.lastNoPotCaption = judgement.potPresent === false ? noPotCaption(judgement) : null;

      // VLM이 ROI에서 조리 용기를 찾지 못했으면(pot_present=false) 5단계·임베딩 판정을 돌리지 않고
      // 미탐지 한 건만 남긴다. VLM이 실제로 본 장면 문장은 캡션 로그에 그대로 보인다.
      if (judgement.potPresent === false) {
        this.options.onEmbeddingError?.(null);
        this.options.onEntry({
          t,
          analysis: mergeNoPot(judgement, heuristic),
          source: "vlm",
          latencyMs: Math.round(this.now() - startedAt),
          error: null,
        });
        return;
      }

      const embeddingConfig = this.options.getEmbedding?.() ?? null;
      if (!embeddingConfig) {
        this.options.onEntry({
          t,
          analysis: mergeVlm(judgement, heuristic),
          source: "vlm",
          latencyMs: Math.round(this.now() - startedAt),
          error: null,
        });
        return;
      }

      try {
        const classified = await this.classify(judgement, embeddingConfig);
        if (this.stopped) return;
        this.options.onEmbeddingError?.(null);
        this.options.onEntry({
          t,
          analysis: mergeEmbedding(judgement, heuristic, classified),
          source: "vlm+embedding",
          latencyMs: Math.round(this.now() - startedAt),
          error: null,
        });
      } catch (error: unknown) {
        if (this.stopped) return;
        // 임베딩만 실패한 경우: 같은 응답의 VLM state_hint로 안전 폴백한다.
        const message = messageOf(error);
        this.options.onEmbeddingError?.(message);
        this.options.onEntry({
          t,
          analysis: mergeVlm(judgement, heuristic),
          source: "vlm",
          latencyMs: Math.round(this.now() - startedAt),
          error: message,
        });
      }
    } catch (error: unknown) {
      if (this.stopped) return;
      // VLM 자체가 실패하면 휴리스틱 결과가 계속 흐른다.
      this.options.onVlmError?.(messageOf(error));
    } finally {
      this.vlmInFlight = false;
    }
  }

  /** 캡션 임베딩 → 5개 상태 프로토타입과 비교. 프로토타입은 캐시에서 온다. */
  private async classify(
    judgement: VlmJudgement,
    config: EmbeddingConfig,
  ): Promise<EmbeddingClassification> {
    const prototypes = await this.prototypes.get(config);
    const [captionVector] = await this.requestEmbedding(config, [judgement.captionKo]);
    if (!captionVector || captionVector.length === 0) {
      throw new Error("캡션 임베딩이 비었습니다.");
    }
    const prototypeDim = prototypes.S0.length;
    if (captionVector.length !== prototypeDim) {
      throw new Error("캡션 임베딩과 프로토타입 임베딩의 차원이 다릅니다.");
    }
    return classifyCaption(captionVector, prototypes, { hint: judgement.state });
  }
}

/** VLM 판정에 이번 프레임의 측정 지표를 붙인다(지표는 휴리스틱이 실제로 잰 값). */
export function mergeVlm(judgement: VlmJudgement, heuristic: LiveAnalysis): LiveAnalysis {
  const judgementAsFrame = vlmToJudgement(judgement, 0);
  return {
    ...heuristic,
    state: judgement.state,
    risk: judgement.risk,
    confidence: judgement.confidence,
    probs: judgementAsFrame.probs,
    evidence: judgement.evidence,
    captionKo: judgement.captionKo,
    captionEn: judgement.captionEn,
    potPresent: true,
    basis: "VLM 판정문(같은 프레임의 픽셀 지표는 참고로 함께 저장)",
    hold: false,
    hint: judgement.state,
  };
}

/**
 * 미탐지 한 건. 조리 용기가 없으므로 5단계 확률·위험도·경보를 만들지 않고,
 * VLM이 적은 실제 장면 설명을 캡션으로 그대로 쓴다.
 */
export function mergeNoPot(judgement: VlmJudgement, heuristic: LiveAnalysis): LiveAnalysis {
  const caption = noPotCaption(judgement);
  return {
    ...heuristic,
    state: "S0",
    risk: 0,
    confidence: judgement.confidence,
    probs: noPotProbs(),
    evidence: judgement.evidence,
    captionKo: caption.ko,
    captionEn: caption.en,
    potPresent: false,
    basis: NO_POT_TEXT.basis,
    hold: false,
    hint: undefined,
    embeddingTop: undefined,
    similarities: undefined,
  };
}

/**
 * 다음 VLM 응답을 기다리는 동안(1초 틱) 직전 미탐지 판정을 이어 간다.
 * 픽셀만 본 이 프레임이 낸 S0 문장 대신 직전 VLM이 본 장면 문장을 유지하고,
 * 근거 줄에는 그 사실을 밝힌다.
 */
export function mergeNoPotHold(
  heuristic: LiveAnalysis,
  caption: { ko: string; en: string },
): LiveAnalysis {
  return {
    ...heuristic,
    state: "S0",
    risk: 0,
    probs: noPotProbs(),
    captionKo: caption.ko,
    captionEn: caption.en,
    potPresent: false,
    basis: `${NO_POT_TEXT.basis} · 다음 VLM 응답 전까지 직전 판정 유지(이 1초 프레임은 픽셀만 봄)`,
    hold: false,
    hint: undefined,
    embeddingTop: undefined,
    similarities: undefined,
  };
}

/**
 * 임베딩 판정을 화면 형식으로 합친다.
 * 캡션·근거 필드는 VLM이 본 것을 그대로 두고, 상태·위험도·확률만 임베딩 판정으로 바꾼다.
 */
export function mergeEmbedding(
  judgement: VlmJudgement,
  heuristic: LiveAnalysis,
  classified: EmbeddingClassification,
): LiveAnalysis {
  return {
    ...heuristic,
    state: classified.state,
    risk: classified.risk,
    confidence: classified.confidence,
    probs: classified.probs,
    evidence: judgement.evidence,
    captionKo: judgement.captionKo,
    captionEn: judgement.captionEn,
    potPresent: true,
    basis: classified.basis,
    hold: classified.hold,
    hint: judgement.state,
    embeddingTop: classified.top,
    similarities: classified.similarities,
  };
}

/** 파이프라인 결과 한 건 → 화면 로그 한 줄. */
export function toLiveLog(entry: LiveEntry, id: string): SessionLog {
  const { analysis } = entry;
  return {
    id,
    t: entry.t,
    state: analysis.state,
    stateHint: analysis.hint ?? analysis.state,
    risk: analysis.risk,
    probs: analysis.probs,
    confidence: analysis.confidence,
    captionKo: analysis.captionKo,
    captionEn: analysis.captionEn,
    evidence: analysis.evidence,
    potPresent: analysis.potPresent ?? true,
    hold: analysis.hold,
    captionLatencyMs: entry.latencyMs,
    source: "live",
    analyzer: entry.source,
    similarities: analysis.similarities,
    embeddingTop: analysis.embeddingTop,
    basis: analysis.basis,
  };
}

/** store의 VLM 설정에서 바로 쓸 수 있는 구성만 골라 낸다. */
export function activeVlm(config: VlmConfig): VlmConfig | null {
  return toVlmConfig(config);
}

/** store의 VLM 설정에서 임베딩 구성만 골라 낸다(같은 키·제공자). */
export function activeEmbedding(config: VlmConfig): EmbeddingConfig | null {
  return toEmbeddingConfig(config);
}
