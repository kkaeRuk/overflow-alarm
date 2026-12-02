// 실시간 분석 파이프라인(설계서 §3.4 (B)~(E)의 앱 쪽 구현).
// 설정한 분석 주기(기본 3초)마다 최신 ROI 프레임 한 장을 휴리스틱으로 분석해
// 상태 배지·위험도 차트·캡션 로그에 밀어 넣고, VLM 키가 있으면 같은 주기로 같은 크롭을
// VLM에 보내 캡션을 받는다.
// 받은 캡션은 의미 임베딩으로 5개 상태 프로토타입과 비교해 최종 판정(상태·위험도·확률)을 만든다.
//   · 임베딩 호출이 실패하면 그 응답에 한해 VLM state_hint로 안전 폴백한다.
//   · VLM 호출이 실패하면 휴리스틱 결과가 그대로 흐르고, 오류는 작은 상태 표시로만 남긴다.
//   · 키가 있는데 아직 첫 응답이 없는 동안에는 휴리스틱을 내보내지 않는다(화면에는 대기 상태만).
//     키를 켜자마자 휴리스틱 판정이 먼저 뜨고 곧 VLM 판정으로 바뀌면, 그 사이 판정을 본 사람이
//     두 판정을 같은 사건으로 받아들이기 어렵기 때문이다(2026-12-01 사용자 요청).
//   · VLM이 살아 있는 동안의 틱은 그 판정을 이어 쓴다. 휴리스틱으로 갈아타면 상태 배지가
//     `안전 ↔ 예열`처럼 주기마다 깜박이고, 곧 도착할 VLM 응답과도 어긋나기 때문이다.
// 2026-12-01: 조리 시작의 첫 프레임을 기준(baseline)으로 잡아 현재 프레임과 함께 두 장으로 보낸다.
// 바닥에 원래 있던 그을음·검은 코팅을 탄화(S4)로 오탐하던 문제를 막기 위해서다.

import { HEURISTIC, NO_POT_TEXT, VLM } from "./config";
import {
  PrototypeEmbeddingCache,
  classifyCaption,
  type ClassificationExclusion,
  type EmbeddingClassification,
  type EmbeddingRequester,
} from "./embeddingClassifier";
import {
  requestEmbeddings,
  toEmbeddingConfig,
  type EmbeddingConfig,
} from "./embeddingClient";
import { HeuristicAnalyzer, probsFromState, type LiveAnalysis } from "./liveAnalyzer";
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
  /**
   * 다음 VLM 응답 전까지 직전 VLM 판정을 그대로 이어 쓴 항목(이 프레임은 VLM이 보지 않았다).
   * 화면은 배지·차트·미탐지 표시를 최신 값으로 이어 받되, 같은 캡션 줄을 로그에 다시 쌓지 않는다.
   */
  carried?: boolean;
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
  /**
   * 테스트에서 갈아 끼우기 위한 VLM 호출자.
   * 세 번째 인자는 기준 프레임 dataUrl이다(기준이 없거나 현재 프레임과 같으면 null).
   */
  request?: (
    config: VlmConfig,
    dataUrl: string,
    baselineDataUrl?: string | null,
  ) => Promise<VlmJudgement>;
  /**
   * 기준 프레임이 잡히거나 지워질 때(화면의 작은 미리보기용).
   * 큰 dataUrl이므로 store가 아니라 컴포넌트 상태에만 둔다.
   */
  onBaseline?: (dataUrl: string | null) => void;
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
  private readonly request: (
    config: VlmConfig,
    dataUrl: string,
    baselineDataUrl?: string | null,
  ) => Promise<VlmJudgement>;
  private readonly requestEmbedding: EmbeddingRequester;
  private readonly intervalMs: number;
  private readonly vlmIntervalMs: number;

  private timer: number | null = null;
  private startAt: number | null = null;
  private lastVlmAt: number | null = null;
  private vlmInFlight = false;
  private stopped = false;
  /**
   * 마지막으로 성공한 VLM(+임베딩) 판정. 다음 VLM 응답이 올 때까지의 틱은 이 판정을 그대로
   * 이어 쓴다. 이 프레임의 휴리스틱(예: 예열)으로 갈아타면 상태 배지가 `안전 ↔ 예열`로
   * 주기마다 깜박이고, 곧 도착할 VLM 응답과 화면이 어긋난다.
   * VLM 호출이 실패하거나 `reset()`·`resetAnalyzer()`를 부르면 비워 휴리스틱 폴백으로 돌아간다.
   */
  private lastVlm: { analysis: LiveAnalysis; source: "vlm" | "vlm+embedding" } | null = null;
  /**
   * VLM 호출이 한 번이라도 실패했는지. 첫 VLM 응답을 기다리는 동안(키는 있는데 아직 응답 전)에는
   * 휴리스틱을 화면에 올리지 않고, 실패한 뒤에만 휴리스틱 폴백으로 내보낸다(2026-12-01 사용자 요청:
   * 키를 켜자마자 휴리스틱 판정이 먼저 뜨던 문제). VLM이 다시 성공하면 false로 돌아간다.
   */
  private vlmFailed = false;
  /**
   * 조리 시작의 정상 상태 프레임(ROI 크롭 dataUrl). VLM에 현재 프레임과 함께 두 장으로 보내
   * 바닥에 원래 있던 그을음·검은 코팅을 탄화(S4)로 오탐하지 않게 한다.
   */
  private baselineDataUrl: string | null = null;
  /**
   * 기준 프레임이 VLM의 `pot_present=true` 확인 전에 잡혔는지.
   * 냄비를 올리기 전에 카메라를 맞추면 엉뚱한 장면이 기준이 되므로, 첫 `true` 응답 프레임으로
   * 한 번만 다시 잡는다.
   */
  private baselinePending = false;
  /**
   * 이 세션에서 이미 팔팔 끓음(S2)이나 넘침 위험(S3)을 한 번이라도 관측했는지.
   * 끓던 냄비의 물이 줄면 거품이 먼저 사라져 액면이 잔잔해지고, 그 순간 냄비 내벽에 눌어붙은 띠·물때 자국이
   * 드러난다. 그런데 거품이 없다는 이유로 임베딩·VLM이 S0(안전)로 떨어뜨리면 진짜 탄화 시작을 놓친다.
   * 그래서 끓음 이력이 있는 세션에서는 내벽·수면 감소 단서가 보일 때 S0 대신 S4로 잇는다(2026-12-02 요청).
   * `reset()`(모드 변경)에서 초기화하고, `resetAnalyzer()`(같은 세션 안의 탐색)에서는 유지한다.
   */
  private boiledSeen = false;

  constructor(private readonly options: LivePipelineOptions) {
    this.now = options.now ?? (() => Date.now());
    this.request =
      options.request ??
      ((config, dataUrl, baselineDataUrl) =>
        requestVlm(config, dataUrl, { timeoutMs: VLM.timeoutMs, baselineDataUrl }));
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

  /** 지금 비교에 쓰는 기준 프레임(아직 없으면 null). */
  get baseline(): string | null {
    return this.baselineDataUrl;
  }

  /** 분석기를 처음 상태로 되돌린다(모드를 바꿀 때). */
  reset() {
    this.analyzer.reset();
    this.startAt = null;
    this.lastVlmAt = null;
    this.lastVlm = null;
    this.vlmFailed = false;
    this.boiledSeen = false;
    this.prototypes.clear();
    this.clearBaseline();
  }

  /**
   * 사용자가 `기준 다시 잡기`를 눌렀을 때: 기준을 비우고 다음 프레임으로 새로 잡는다.
   * 냄비를 바꿨거나 화면을 옮겼을 때 한 번 누르면 그 화면이 새 정상 기준이 된다.
   */
  resetBaseline() {
    this.clearBaseline();
    // 다음 틱에서 새 기준으로 바로 VLM 비교가 돌도록 호출 간격을 되돌린다.
    this.lastVlmAt = null;
  }

  private clearBaseline() {
    this.baselineDataUrl = null;
    this.baselinePending = false;
    this.options.onBaseline?.(null);
  }

  /**
   * 분석기 상태만 되돌린다(탐색 바로 재생 위치를 옮겼을 때).
   * 세션 시계는 그대로 두어 차트의 x축이 거꾸로 가지 않게 한다.
   * 직전 프레임과의 차분·히스테리시스 래치를 초기화해, 위치를 건너뛴 순간의
   * 큰 프레임 차이가 '넘침 위험'으로 오탐되지 않게 한다.
   * 기준 프레임은 그대로 둔다(같은 영상 안을 오가는 것이므로). 다른 장면이면 `기준 다시 잡기`.
   */
  resetAnalyzer() {
    this.analyzer.reset();
    this.lastVlmAt = null;
    this.lastVlm = null;
    this.vlmFailed = false;
  }

  /**
   * 한 번 분석한다. VLM은 응답을 기다리지 않고 띄워 두므로(비동기) 분석 주기가 막히지 않는다.
   * VLM 응답은 도착하면 같은 세션일 때만 따로 한 건 더 남긴다.
   */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const frame = this.options.getFrame();
    if (!frame) return;

    // 실시간 분석을 시작한 첫 프레임을 '조리 시작 정상 상태' 기준으로 잡아 둔다.
    if (this.baselineDataUrl === null) {
      this.baselineDataUrl = frame.dataUrl;
      this.baselinePending = true;
      this.options.onBaseline?.(this.baselineDataUrl);
    }

    const now = this.now();
    const t = this.currentSeconds(now);

    const config = this.options.getVlm();
    // VLM을 껐으면(키를 지웠거나 제공자를 '없음'으로 바꿨으면) 들고 있던 판정도 버린다.
    if (!config) this.lastVlm = null;

    const heuristic = this.analyzer.analyze(frame.imageData);
    if (this.stopped) return;

    const held = this.lastVlm;
    // 키는 있는데 아직 첫 VLM 응답도, 실패도 없는 구간: 이 프레임의 휴리스틱은 화면에 올리지 않는다.
    // (예전에는 키를 켜자마자 휴리스틱 판정이 먼저 배지·로그에 뜨고, 곧 도착한 VLM 판정으로 바뀌었다.)
    const waitingFirstVlm = config !== null && this.lastVlm === null && !this.vlmFailed;
    if (held) {
      // VLM이 살아 있는 동안의 틱: 이 프레임의 휴리스틱 판정으로 갈아타지 않고 직전 VLM 판정을
      // 그대로 이어 준다(상태·위험도·확률·신뢰도·캡션·근거·출처 모두). 미탐지 판정도 같이 이어진다.
      this.options.onEntry({
        t,
        analysis: held.analysis,
        source: held.source,
        latencyMs: null,
        error: null,
        carried: true,
      });
    } else if (!waitingFirstVlm) {
      // VLM이 없거나(config === null), 호출이 실패한 상태(vlmFailed): 휴리스틱을 그대로 흘려보낸다.
      // 끓음 이력 뒤 내벽·수면 감소 단서가 있는 프레임이면 휴리스틱도 S0 대신 S4로 잇는다.
      const shown = applyBoilHistoryS4Guard(heuristic, this.boiledSeen);
      this.noteBoiling(shown);
      this.options.onEntry({ t, analysis: shown, source: "heuristic", latencyMs: null, error: null });
    }

    if (!config) return;
    const due = this.lastVlmAt === null || now - this.lastVlmAt >= this.vlmIntervalMs;
    if (!due || this.vlmInFlight) return;

    this.vlmInFlight = true;
    this.lastVlmAt = now;
    const startedAt = this.now();
    // 현재 프레임이 기준과 같으면 비교할 것이 없으므로 한 장으로 보낸다(첫 틱).
    const baseline = this.baselineDataUrl === frame.dataUrl ? null : this.baselineDataUrl;
    void this.runVlm(config, frame.dataUrl, baseline, heuristic, t, startedAt);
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
    baselineDataUrl: string | null,
    heuristic: LiveAnalysis,
    t: number,
    startedAt: number,
  ): Promise<void> {
    // 프로토타입 임베딩을 VLM 요청과 **병렬로** 먼저 띄운다.
    // 예전에는 VLM 응답을 받은 뒤 classify()에서 처음 불렀기 때문에, 첫 판정의 지연이
    // (VLM 왕복) + (프로토타입 임베딩 왕복)으로 더해졌다. 캐시는 세션에서 한 번만 채우므로
    // 지금 미리 시작해 두면 첫 응답부터 캐시를 맞아 바로 분류한다(2026-12-02 사용자 요청:
    // 샘플 화면에서 VLM 결과가 너무 늦게 나온다).
    this.prefetchPrototypes();

    // 기준 비교 중이면 S4의 근거가 스스로 어긋난 응답을 한 단계 낮춘다.
    // 그 뒤 끓음 이력 + 내벽 변화 가드를 적용한다(끓음 뒤 거품이 사라진 프레임을 S0로 떨어뜨리지 않는다).
    const boiledBefore = this.boiledSeen;
    const finalize = (analysis: LiveAnalysis): LiveAnalysis => {
      const compared = baselineDataUrl
        ? applyBaselineS4Guard(analysis, { boiled: boiledBefore })
        : analysis;
      return applyBoilHistoryS4Guard(compared, boiledBefore);
    };
    const emit = (
      analysis: LiveAnalysis,
      source: "vlm" | "vlm+embedding",
      error: string | null,
    ) => {
      // 다음 틱부터 이 판정을 이어 쓴다(그 사이 프레임을 휴리스틱이 다르게 봐도 화면은 그대로).
      this.lastVlm = { analysis, source };
      this.noteBoiling(analysis);
      this.options.onEntry({
        t,
        analysis,
        source,
        latencyMs: Math.round(this.now() - startedAt),
        error,
      });
    };

    try {
      const judgement = await this.request(config, dataUrl, baselineDataUrl);
      if (this.stopped) return;
      // 응답이 왔으므로 다음부터는 첫 응답 대기가 아니다(실패 이력도 지운다).
      this.vlmFailed = false;
      this.options.onVlmError?.(null);

      // VLM이 ROI에서 조리 용기를 찾지 못했으면(pot_present=false) 5단계·임베딩 판정을 돌리지 않고
      // 미탐지 한 건만 남긴다. VLM이 실제로 본 장면 문장은 캡션 로그에 그대로 보인다.
      if (judgement.potPresent === false) {
        // 시작 프레임이 냄비 화면이 아니었다: 기준을 아직 확정하지 않고 미뤄 둔다.
        // 다음 pot_present=true 프레임을 기준으로 삼는다(카메라를 맞추기 전에 잡힌 장면이 굳지 않게).
        this.baselinePending = true;
        this.options.onEmbeddingError?.(null);
        emit(mergeNoPot(judgement, heuristic), "vlm", null);
        return;
      }

      // 처음 냄비를 확인한 프레임으로 기준을 한 번 다시 잡는다(위에서 비웠거나, 첫 응답이 true일 때).
      if (this.baselinePending) {
        this.baselinePending = false;
        if (this.baselineDataUrl !== dataUrl) {
          this.baselineDataUrl = dataUrl;
          this.options.onBaseline?.(dataUrl);
        }
      }

      const embeddingConfig = this.options.getEmbedding?.() ?? null;
      if (!embeddingConfig) {
        emit(finalize(mergeVlm(judgement, heuristic)), "vlm", null);
        return;
      }

      try {
        const classified = await this.classify(judgement, embeddingConfig);
        if (this.stopped) return;
        this.options.onEmbeddingError?.(null);
        emit(finalize(mergeEmbedding(judgement, heuristic, classified)), "vlm+embedding", null);
      } catch (error: unknown) {
        if (this.stopped) return;
        // 임베딩만 실패한 경우: 같은 응답의 VLM state_hint로 안전 폴백한다.
        const message = messageOf(error);
        this.options.onEmbeddingError?.(message);
        emit(finalize(mergeVlm(judgement, heuristic)), "vlm", message);
      }
    } catch (error: unknown) {
      if (this.stopped) return;
      // VLM 자체가 실패하면 들고 있던 판정을 버리고 다음 틱부터 휴리스틱 결과가 흐른다.
      // 이 실패를 기록해 두어야 다음 틱이 '첫 응답 대기'가 아니라 '휴리스틱 폴백'으로 내보낸다.
      this.lastVlm = null;
      this.vlmFailed = true;
      this.options.onVlmError?.(messageOf(error));
    } finally {
      this.vlmInFlight = false;
    }
  }

  /** 판정 하나를 끓음 이력에 기록한다(표시 상태나 VLM 힌트가 S2·S3이면 이 세션은 끓은 적이 있다). */
  private noteBoiling(analysis: LiveAnalysis) {
    if (analysis.potPresent === false) return;
    if (
      analysis.state === "S2" ||
      analysis.state === "S3" ||
      analysis.hint === "S2" ||
      analysis.hint === "S3"
    ) {
      this.boiledSeen = true;
    }
  }

  /**
   * 상태 프로토타입 임베딩을 미리 시작해 둔다(VLM 응답을 기다리지 않는다).
   * 임베딩 구성이 없으면(키 없음·제공자 없음) 아무것도 하지 않고, 캐시에 이미 있으면
   * 같은 약속을 돌려주고 끝난다(중복 호출 없음).
   * 여기서 생기는 실패는 삼킨다 — 처리하지 않은 약속 거부를 만들지 않으면서, 같은 응답의
   * classify()가 캐시에서 지워진 키로 다시 시도해 기존 폴백(임베딩 실패 시 VLM 힌트)을 그대로 쓴다.
   */
  private prefetchPrototypes(): void {
    const embeddingConfig = this.options.getEmbedding?.() ?? null;
    if (!embeddingConfig) return;
    void this.prototypes.get(embeddingConfig).catch(() => {
      // 실패는 classify()가 다시 시도하며 onEmbeddingError로 화면에 알린다.
    });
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
    // VLM이 "연기 없음 + 냄비 바닥 정상"이라고 적었는데 문장 임베딩만 S4를 1등으로 뽑는 경우를 막는다.
    // 단, 끓음 이력이 있는 세션에서 내벽 눌어붙음·수면 감소 단서가 있으면 정당한 S4이므로 빼지 않는다.
    const exclusion = ungroundedS4(judgement, { boiled: this.boiledSeen });
    return classifyCaption(
      captionVector,
      prototypes,
      exclusion ? { hint: judgement.state, exclude: exclusion } : { hint: judgement.state },
    );
  }
}

/**
 * VLM이 적은 캡션에 '불로 인한 갈변·눌어붙음' 관찰이 있는지.
 *
 * 불투명한 액체(크림·우유·소스·국물)는 바닥을 덮어 금속 바닥이 드러나지 않고, 타기 시작해도
 * 처음엔 검게 타기보다 갈색·누런색으로 갈변한다. 그래서 `potBottom === "normal"`·연기 없음만 보고
 * 탄화 근거가 없다고 버리면 진짜 탄화를 놓친다(2026-12-02 사용자 지적: 생크림 탄 영상 미탐지).
 *
 * 다만 '탄화·검게 탔다' 같은 바닥 주장만으로는 인정하지 않는다. 기준 프레임 가드가 막는 오탐
 * (바닥에 원래 그을음이 있는 냄비를 "바닥이 검게 탄화되었다"고 적은 응답)과 구분해야 하므로,
 * 액체·음식의 갈색 변화나 눌어붙음처럼 바닥이 가려져 있어도 보이는 단서만 센다.
 */
const BROWNING_PATTERNS: RegExp[] = [
  /갈변/,
  /갈색으로 (변|눌|타|익|물들)/,
  /누렇게 (변|눌|타|익)/,
  /누런 갈색/,
  /눌어 ?붙/,
  /눋/,
  /타들어/,
  /탄 ?냄새/,
  /brown(ing|ed)\b/i,
  /turn(s|ed|ing)? (a )?brown/i,
  /stick(ing|s|ked)? to the (pot|pan|bottom)/i,
  /stuck to the (pot|pan|bottom)/i,
  /scorch/i,
  /caramel/i,
];

export function hasBrowningEvidence(text: string): boolean {
  if (!text.trim()) return false;
  return BROWNING_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * 냄비 안쪽 벽(내벽)에 남은 잔여물·수면 감소 자국 단서.
 *
 * 물이 졸기 시작하면 거품이 먼저 사라져 액면이 잔잔해 보인다. 그때 냄비 내벽에는 수면이 내려간 자리부터
 * 젖은 자국·말라붙은 물때·눌어붙은 띠(잔여물)가 드러난다. 캡션만 보면 "기포 없음"이 눈에 띄어 S0(안전)로
 * 읽히지만, 직전에 끓음(S2·S3)이 있었던 세션이라면 이 자국이 탄화 시작의 신호다(2026-12-02 사용자 지적).
 * 그래서 캡션·판정문에서 내벽 자국이나 수면 감소를 말하는 문장을 찾는 데 쓴다.
 */
const INNER_WALL_RESIDUE_PATTERNS: RegExp[] = [
  /안쪽\s*벽/,
  /내벽/,
  /벽면/,
  /벽에\s*(남|드러|붙|번|묻|얼룩)/,
  /물때/,
  /말라\s*붙/,
  /눌어\s*붙은\s*(띠|자국|테두리|잔여물|흔적)/,
  /(갈색|누런|누렇게|검은|하얀|회색)\s*띠/,
  /잔여물/,
  /수면[이가은]?\s*(내려|낮아|줄어)/,
  /액면[이가은]?\s*(내려|낮아|줄어)/,
  /(물|액체)[이가]\s*(줄어|졸아)/,
  /졸아\s*(들|서|없|버)/,
  /바닥이\s*드러/,
  /water\s*(line|level)\s*(has\s*)?(dropped|fallen|lower)/i,
  /inner\s*(wall|side)/i,
  /dried[\s-]?(on|out)?\s*(ring|band|residue|mark)/i,
  /residue\s*(ring|band|on the (inner )?wall)/i,
  /tide\s*mark/i,
];

export function hasInnerWallResidueEvidence(text: string): boolean {
  if (!text.trim()) return false;
  return INNER_WALL_RESIDUE_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * VLM이 적은 근거가 탄화(S4)를 뒷받침하지 않는 응답인지. 그러면 그 응답의 임베딩 판정에서 S4를
 * 후보에서 뺀다(embeddingClassifier의 `exclude`).
 *
 * 2026-12-01 사용자 지적: "냄비 안에 크림이 부어지고 있습니다" 같은 잔잔한 캡션에서 VLM은 S0(연기 없음,
 * 바닥 정상)이라고 했는데 문장 임베딩만 S4와 가까워 탄화 위험 경보가 떴다. 문장 모양만으로는 S4 근거가
 * 될 수 없으므로, 연기와 바닥 변화가 모두 없다고 적힌 응답에서는 S4를 최종 상태로 쓰지 않는다.
 *
 * 진짜 탄화는 그대로 둔다: 연기가 보이거나(smoke.present=true), 바닥이 검어졌다(darkening·blackened)고
 * 적혔거나, 불투명 액체가 갈변·눌어붙었다고 캡션에 적혔으면 제외하지 않는다. VLM 스스로 S4라고 한
 * 응답도 여기서 건드리지 않는다(그런 모순은 기준 프레임 비교 중에만 `applyBaselineS4Guard`가 다룬다).
 */
export function ungroundedS4(
  judgement: VlmJudgement,
  options: { boiled?: boolean } = {},
): ClassificationExclusion | null {
  if (judgement.potPresent === false) return null;
  if (judgement.state === "S4") return null;
  if (judgement.evidence.smoke.present) return null;
  if (judgement.evidence.potBottom !== "normal") return null;
  // 바닥이 크림에 가려 normal로 잡혀도 표면·가장자리 갈변·눌어붙음이 적혔으면 탄화 근거가 있다.
  if (hasBrowningEvidence(`${judgement.captionKo} ${judgement.captionEn}`)) return null;
  // 끓음 이력이 있는 세션에서 내벽 눌어붙은 띠·수면 감소 자국이 적혔으면 정당한 S4다(거품이 없어도).
  if (
    options.boiled &&
    hasInnerWallResidueEvidence(`${judgement.captionKo} ${judgement.captionEn}`)
  ) {
    return null;
  }
  return { states: ["S4"], reason: "VLM 근거에 연기가 없고 냄비 바닥도 정상이라 탄화 근거가 없음" };
}

/**
 * 기준 프레임과 비교 중인데 VLM이 S4(탄화)라고 하면서 스스로 적은 근거가 S4를 뒷받침하지 않는
 * 경우(연기 없음 + 냄비 바닥 정상)를 한 단계 낮춘다. 바닥에 원래 그을음이 있는 냄비를 비추면
 * 모델이 첫 프레임만 보고 S4라고 적는 일이 있어, 그런 모순된 응답을 화면 경보로 올리지 않는다.
 * 기준 프레임 없이(한 장 판정) 쓰면 진짜 탄화까지 놓칠 수 있으므로 두 장 비교일 때만 적용한다.
 * 연기가 보이거나 바닥이 검어졌다고 적혔다면(S4의 정상 근거) 그대로 둔다.
 *
 * 불투명 액체 탄화(2026-12-02): 크림·소스가 바닥을 덮으면 금속 바닥이 드러나지 않아 `potBottom`이
 * normal로 잡히고 연기도 약하다. 그래도 캡션에 표면·가장자리의 갈변·눌어붙음이 적혔으면 VLM의 S4를
 * 낮추지 않는다. 그 단서가 없는 응답(바닥만 검다고 주장)은 예전처럼 S2로 낮춘다.
 *
 * 내벽 잔여물(2026-12-02): 끓던 냄비의 수면이 내려가면 내벽에 눌어붙은 띠·물때 자국이 드러나는데, 바닥은
 * 액체에 가려 normal이고 연기도 약할 수 있다. `boiled`(세션 내 끓음 이력)가 있고 그런 자국이 적혔으면
 * S4를 유지한다. 끓음 이력이 없으면(처음부터 그을음·잔여물이 있는 냄비) 예전처럼 S2로 낮춰 오탐을 막는다.
 */
export function applyBaselineS4Guard(
  analysis: LiveAnalysis,
  options: { boiled?: boolean } = {},
): LiveAnalysis {
  if (analysis.state !== "S4" || analysis.potPresent === false) return analysis;
  if (analysis.evidence.smoke.present) return analysis;
  if (analysis.evidence.potBottom !== "normal") return analysis;
  if (hasBrowningEvidence(`${analysis.captionKo} ${analysis.captionEn}`)) {
    return {
      ...analysis,
      basis: `${analysis.basis} · 불투명 액체의 갈변·눌어붙음 근거가 있어 S4 유지`,
    };
  }
  // 2026-12-02: 물이 졸면 거품이 먼저 사라져 액면이 잔잔해지고, 내벽에 눌어붙은 띠·물때 자국만 남는다.
  // 이때는 바닥이 액체에 가려 normal로 잡히고 연기도 약해 위의 갈변 단서가 없을 수 있다. 직전에 끓음
  // (S2·S3)이 있었던 세션이라면 이 자국은 정당한 S4 근거이므로 S2로 깎지 않는다. 끓음 이력이 없는
  // (처음부터 그을음·잔여물이 있는 냄비) 응답은 예전처럼 S2로 낮춰 오탐을 막는다.
  if (options.boiled && hasInnerWallResidueEvidence(`${analysis.captionKo} ${analysis.captionEn}`)) {
    return {
      ...analysis,
      basis: `${analysis.basis} · 직전 끓음 이력과 내벽 눌어붙음·수면 감소 근거가 있어 S4 유지`,
    };
  }

  const confidence = Math.min(analysis.confidence, 0.8);
  return {
    ...analysis,
    state: "S2",
    risk: Math.min(analysis.risk, 70),
    confidence,
    probs: probsFromState("S2", confidence),
    basis: `${analysis.basis} · 기준 대비 새 탄화 근거가 없어(연기 없음·바닥 정상) S4를 S2로 낮춤`,
  };
}

/**
 * 직전 끓음 이력 + 내벽 변화 가드(2026-12-02 사용자 요청).
 *
 * 물이 졸기 시작하면 거품이 가장 먼저 사라져 액면이 잔잔해진다. 그 순간 냄비 내벽에는 수면이 내려간
 * 자리부터 젖은 자국·말라붙은 물때·눌어붙은 띠가 드러난다. VLM·임베딩은 "기포 없음"을 크게 보고 이
 * 프레임을 S0(안전)로 떨어뜨리기 쉬운데, 그것이 바로 탄화가 시작되는 순간이다(생크림 탄 영상 미탐지).
 *
 * 그래서 이 세션에서 이미 S2(팔팔 끓음)·S3(넘침 위험)을 관측한 적이 있고, 캡션·판정문에 내벽
 * 눌어붙음·수면 감소·갈변 단서가 있으면 표시 상태를 S4(탄화 위험)로 잇는다. 위험도는 S4 범위(≥95)보다
 * 낮추지 않고, 확률은 S4 중심으로 다시 만든다. 끓음 이력이 없는 세션(처음부터 그을린 빈 냄비)에는
 * 적용하지 않아 기존 오탐 차단을 그대로 유지한다.
 */
export function applyBoilHistoryS4Guard(
  analysis: LiveAnalysis,
  boiledBefore: boolean,
): LiveAnalysis {
  if (!boiledBefore) return analysis;
  if (analysis.potPresent === false) return analysis;
  if (analysis.state !== "S0" && analysis.state !== "S1") return analysis;
  if (!hasInnerWallResidueEvidence(`${analysis.captionKo} ${analysis.captionEn}`)) return analysis;

  const confidence = Math.max(analysis.confidence, 0.6);
  return {
    ...analysis,
    state: "S4",
    risk: Math.max(analysis.risk, 95),
    confidence,
    probs: probsFromState("S4", confidence),
    hold: false,
    basis: `${analysis.basis} · 세션에서 이미 끓음(S2·S3)이 있었고 내벽 눌어붙음·수면 감소 단서가 있어 ${analysis.state} 대신 S4로 이어 판정`,
  };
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
