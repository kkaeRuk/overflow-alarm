// 실시간 분석 파이프라인.
// 1초마다 최신 ROI 프레임 한 장을 휴리스틱으로 분석해 상태 배지·위험도 차트·캡션 로그에
// 밀어 넣고, VLM 키가 있으면 2.5초 간격으로 같은 크롭을 VLM에 보내 문장을 덧붙인다.
// VLM이 실패하면 휴리스틱 결과가 그대로 흐르고, 오류는 작은 상태 표시로만 남긴다.

import { HEURISTIC, VLM } from "./config";
import { HeuristicAnalyzer, type LiveAnalysis } from "./liveAnalyzer";
import type { SampledFrame } from "./frame";
import type { SessionLog } from "./types";
import {
  requestVlm,
  toVlmConfig,
  vlmToJudgement,
  type VlmConfig,
  type VlmJudgement,
} from "./vlmClient";

export type LiveSource = "heuristic" | "vlm";

export interface LiveEntry {
  /** 세션 시작부터 흐른 초(정수). 로그·차트의 x축이다. */
  t: number;
  analysis: LiveAnalysis;
  source: LiveSource;
  /** VLM 응답 지연(ms). 휴리스틱은 null(브라우저 안 계산). */
  latencyMs: number | null;
  /** 직전 VLM 호출이 실패했다면 그 이유(휴리스틱 폴백 표시용). */
  error: string | null;
}

export interface LivePipelineOptions {
  /** 최신 ROI 프레임. 아직 없으면 null. */
  getFrame: () => SampledFrame | null;
  /** 지금 설정의 VLM 구성(키 없음/제공자 없음이면 null). */
  getVlm: () => VlmConfig | null;
  onEntry: (entry: LiveEntry) => void;
  /** VLM이 실패했을 때(휴리스틱 폴백). 다음 성공 때 null로 지운다. */
  onVlmError?: (message: string | null) => void;
  now?: () => number;
  /** 테스트에서 갈아 끼우기 위한 VLM 호출자. */
  request?: (config: VlmConfig, dataUrl: string) => Promise<VlmJudgement>;
  intervalMs?: number;
  vlmIntervalMs?: number;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export class LivePipeline {
  private readonly analyzer = new HeuristicAnalyzer();
  private readonly now: () => number;
  private readonly request: (config: VlmConfig, dataUrl: string) => Promise<VlmJudgement>;
  private readonly intervalMs: number;
  private readonly vlmIntervalMs: number;

  private timer: number | null = null;
  private startAt: number | null = null;
  private lastVlmAt: number | null = null;
  private vlmInFlight = false;
  private stopped = false;

  constructor(private readonly options: LivePipelineOptions) {
    this.now = options.now ?? (() => Date.now());
    this.request =
      options.request ??
      ((config, dataUrl) => requestVlm(config, dataUrl, { timeoutMs: VLM.timeoutMs }));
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
    if (this.startAt === null) this.startAt = now;
    const t = Math.max(0, Math.round((now - this.startAt) / 1000));

    const heuristic = this.analyzer.analyze(frame.imageData);
    if (this.stopped) return;
    this.options.onEntry({ t, analysis: heuristic, source: "heuristic", latencyMs: null, error: null });

    const config = this.options.getVlm();
    if (!config) return;
    const due = this.lastVlmAt === null || now - this.lastVlmAt >= this.vlmIntervalMs;
    if (!due || this.vlmInFlight) return;

    this.vlmInFlight = true;
    this.lastVlmAt = now;
    const startedAt = this.now();
    void this.request(config, frame.dataUrl)
      .then((judgement) => {
        if (this.stopped) return;
        this.options.onVlmError?.(null);
        this.options.onEntry({
          t,
          analysis: mergeVlm(judgement, heuristic),
          source: "vlm",
          latencyMs: Math.round(this.now() - startedAt),
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (this.stopped) return;
        this.options.onVlmError?.(messageOf(error));
      })
      .finally(() => {
        this.vlmInFlight = false;
      });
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
    basis: "VLM 판정문(같은 프레임의 픽셀 지표는 참고로 함께 저장)",
  };
}

/** 파이프라인 결과 한 건 → 화면 로그 한 줄. */
export function toLiveLog(entry: LiveEntry, id: string): SessionLog {
  const { analysis } = entry;
  return {
    id,
    t: entry.t,
    state: analysis.state,
    stateHint: analysis.state,
    risk: analysis.risk,
    probs: analysis.probs,
    confidence: analysis.confidence,
    captionKo: analysis.captionKo,
    captionEn: analysis.captionEn,
    evidence: analysis.evidence,
    hold: false,
    captionLatencyMs: entry.latencyMs,
    source: "live",
    analyzer: entry.source,
  };
}

/** store의 VLM 설정에서 바로 쓸 수 있는 구성만 골라 낸다. */
export function activeVlm(config: VlmConfig): VlmConfig | null {
  return toVlmConfig(config);
}
