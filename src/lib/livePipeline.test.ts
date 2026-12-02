import { describe, expect, it, vi } from "vitest";

import type { EmbeddingConfig } from "@/lib/embeddingClient";
import { STATE_ORDER } from "@/lib/config";
import type { SampledFrame } from "@/lib/frame";
import { prototypeTextsFor } from "@/lib/embeddingClassifier";
import { LivePipeline, hasBrowningEvidence, hasInnerWallResidueEvidence, toLiveLog, ungroundedS4, type LiveEntry } from "@/lib/livePipeline";
import { EVIDENCE_BY_STATE } from "@/lib/mockSession";
import type { StateCode } from "@/lib/types";
import type { VlmConfig, VlmJudgement } from "@/lib/vlmClient";

const CONFIG: VlmConfig = { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test" };
const EMBEDDING_CONFIG: EmbeddingConfig = {
  provider: "openai",
  model: "text-embedding-3-small",
  apiKey: "sk-test",
};

/** 상태마다 다른 축을 쓰는 단순 임베딩(테스트용). */
function axisVector(code: StateCode, noise = 0.1): number[] {
  const vector = new Array(5).fill(noise);
  vector[STATE_ORDER.indexOf(code)] = 1;
  return vector;
}

/** 문장이 어느 상태의 변형 문장인지 찾는다(테스트에서 프로토타입 벡터를 만들기 위해). */
function stateOfText(text: string): StateCode {
  for (const code of STATE_ORDER) {
    if (prototypeTextsFor(code).includes(text)) return code;
  }
  throw new Error(`프로토타입 문장이 아닙니다: ${text}`);
}

/** 프로토타입 문장은 자기 상태 축으로, 캡션은 지정한 상태 축으로 돌려주는 가짜 임베딩 호출자. */
function fakeEmbedding(captionCode: StateCode = "S3") {
  return vi.fn(async (_config: EmbeddingConfig, texts: string[]) =>
    texts.length === 1 && !prototypeTextsFor("S0").includes(texts[0])
      ? [axisVector(captionCode)]
      : texts.map((text) => axisVector(stateOfText(text), 0)),
  );
}

/** 캡션 1문장 임베딩 호출만 골라낸다(상태마다 3문장인 프로토타입 선로딩 호출과 구분). */
function captionEmbeddingCalls(requestEmbedding: ReturnType<typeof vi.fn>) {
  return requestEmbedding.mock.calls.filter((call) => (call[1] as string[]).length === 1);
}

function makeFrame(value = 120, dataUrl = "data:image/jpeg;base64,QUJD"): SampledFrame {
  const width = 8;
  const height = 8;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return {
    dataUrl,
    imageData: { data, width, height } as unknown as ImageData,
    t: 0,
    width,
    height,
  };
}

const JUDGEMENT: VlmJudgement = {
  state: "S3",
  risk: 88,
  confidence: 0.7,
  captionKo: "거품이 테두리까지 차올랐다.",
  captionEn: "Foam has climbed to the rim.",
  evidence: EVIDENCE_BY_STATE.S3,
  potPresent: true,
};

/** VLM이 '냄비가 보이지 않는다'고 답한 경우. */
const NO_POT_JUDGEMENT: VlmJudgement = {
  state: "S0",
  risk: 0,
  confidence: 0.8,
  captionKo: "책상과 키보드가 보이며 냄비가 없습니다.",
  captionEn: "A desk and keyboard are visible; there is no pot.",
  evidence: EVIDENCE_BY_STATE.S0,
  potPresent: false,
};

/**
 * 바닥에 원래 그을음이 있는 냄비를 첫 프레임만 보고 S4라고 적은 응답(오탐 모양).
 * 연기도 없고 바닥은 정상이라고 스스로 적어 근거가 서로 어긋난다.
 */
const SOOT_S4_JUDGEMENT: VlmJudgement = {
  state: "S4",
  risk: 97,
  confidence: 0.9,
  captionKo: "냄비가 보이며 바닥이 검게 탄화되었습니다.",
  captionEn: "A pot is visible and its bottom is blackened.",
  evidence: {
    ...EVIDENCE_BY_STATE.S4,
    smoke: { present: false, color: "none" },
    potBottom: "normal",
  },
  potPresent: true,
};

/** 정말로 탄화된 경우(연기·검은 바닥) — 이 응답은 그대로 S4로 둔다. */
const REAL_S4_JUDGEMENT: VlmJudgement = {
  ...SOOT_S4_JUDGEMENT,
  evidence: { ...EVIDENCE_BY_STATE.S4 },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 응답 시점을 테스트가 직접 정하는 약속. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function build(options: {
  frames?: SampledFrame[];
  vlm?: VlmConfig | null;
  embedding?: EmbeddingConfig | null;
  request?: (config: VlmConfig, dataUrl: string, baseline?: string | null) => Promise<VlmJudgement>;
  requestEmbedding?: (config: EmbeddingConfig, texts: string[]) => Promise<number[][]>;
  onVlmError?: (message: string | null) => void;
  onEmbeddingError?: (message: string | null) => void;
  videoSeconds?: number | null;
  intervalMs?: number;
  vlmIntervalMs?: number;
}) {
  const entries: LiveEntry[] = [];
  const errors: Array<string | null> = [];
  const embeddingErrors: Array<string | null> = [];
  const baselines: Array<string | null> = [];
  let now = 0;
  const request = vi.fn(options.request ?? (async () => JUDGEMENT));
  const embedding = fakeEmbedding();
  const requestEmbedding = vi.fn(options.requestEmbedding ?? embedding);
  const pipeline = new LivePipeline({
    getFrame: () => (options.frames ? options.frames.shift() ?? null : makeFrame()),
    getVlm: () => options.vlm ?? null,
    getEmbedding: options.embedding === undefined ? undefined : () => options.embedding ?? null,
    onEntry: (entry) => entries.push(entry),
    onBaseline: (dataUrl) => baselines.push(dataUrl),
    onVlmError: (message) => {
      errors.push(message);
      options.onVlmError?.(message);
    },
    onEmbeddingError: (message) => {
      embeddingErrors.push(message);
      options.onEmbeddingError?.(message);
    },
    getVideoSeconds: options.videoSeconds === undefined ? undefined : () => options.videoSeconds ?? null,
    now: () => now,
    request,
    requestEmbedding,
    // 지정하지 않으면 config의 기본값(분석 3초·VLM 3초)을 쓴다.
    intervalMs: options.intervalMs,
    vlmIntervalMs: options.vlmIntervalMs,
  });
  return {
    pipeline,
    entries,
    errors,
    embeddingErrors,
    baselines,
    request,
    requestEmbedding,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("실시간 분석 파이프라인", () => {
  it("설정한 분석 주기(기본 3초)마다 휴리스틱 결과를 한 건씩 남긴다", async () => {
    const { pipeline, entries, advance } = build({ vlm: null });
    await pipeline.tick();
    advance(3000);
    await pipeline.tick();

    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.t)).toEqual([0, 3]);
    expect(entries.every((entry) => entry.source === "heuristic")).toBe(true);
    expect(entries[0].latencyMs).toBeNull();
  });

  it("VLM이 설정되면 호출해 VLM 항목을 남긴다", async () => {
    const { pipeline, entries, request } = build({ vlm: CONFIG });
    await pipeline.tick();
    await flush();

    expect(request).toHaveBeenCalledTimes(1);
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("vlm");
    expect(entries[0].analysis.state).toBe("S3");
    expect(entries[0].latencyMs).not.toBeNull();
  });

  it("키가 있는데 첫 VLM 응답 전이면 휴리스틱을 내보내지 않는다", async () => {
    const pending = deferred<VlmJudgement>();
    const { pipeline, entries, advance } = build({
      vlm: CONFIG,
      request: () => pending.promise,
    });

    await pipeline.tick(); // 첫 틱: VLM 요청만 띄우고 아무 판정도 올리지 않는다
    advance(3000);
    await pipeline.tick(); // 응답 전 틱: 여전히 대기
    expect(entries).toHaveLength(0);

    pending.resolve(JUDGEMENT);
    await flush();

    // 첫 응답이 도착했을 때 비로소 화면에 한 건이 올라간다(휴리스틱 줄은 한 번도 없다).
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("vlm");
    expect(entries.every((entry) => entry.source !== "heuristic")).toBe(true);
  });

  it("분석 주기(3초) 안에는 VLM을 다시 부르지 않는다", async () => {
    const { pipeline, advance, request } = build({ vlm: CONFIG });
    await pipeline.tick();
    await flush();
    advance(1000);
    await pipeline.tick();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);

    advance(2000);
    await pipeline.tick();
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("VLM이 실패하면 다음 틱부터 휴리스틱 폴백으로 내보내고 오류를 알린다", async () => {
    const { pipeline, entries, errors, advance } = build({
      vlm: CONFIG,
      request: async () => {
        throw new Error("HTTP 429");
      },
    });
    await pipeline.tick();
    await flush();

    // 첫 응답 전에는 휴리스틱도 내보내지 않는다. 실패를 안 뒤에야 폴백이 흐른다.
    expect(entries).toHaveLength(0);
    expect(errors.at(-1)).toContain("429");

    advance(3000);
    await pipeline.tick();
    await flush();
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("heuristic");
  });

  it("키가 없으면 지금까지처럼 첫 틱부터 휴리스틱을 내보낸다", async () => {
    const { pipeline, entries } = build({ vlm: null });
    await pipeline.tick();
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("heuristic");
  });

  it("응답을 기다리는 동안 다음 틱이 와도 중복 호출하지 않는다", async () => {
    const pending = deferred<VlmJudgement>();
    const { pipeline, advance, request } = build({
      vlm: CONFIG,
      request: () => pending.promise,
    });

    await pipeline.tick();
    advance(3000);
    await pipeline.tick();
    expect(request).toHaveBeenCalledTimes(1);

    pending.resolve(JUDGEMENT);
    await flush();
  });

  it("프레임이 아직 없으면 아무것도 남기지 않는다", async () => {
    const { pipeline, entries } = build({ frames: [], vlm: null });
    await pipeline.tick();
    expect(entries).toHaveLength(0);
  });

  it("stop 뒤에 도착한 VLM 응답은 버린다", async () => {
    const pending = deferred<VlmJudgement>();
    const { pipeline, entries } = build({
      vlm: CONFIG,
      request: () => pending.promise,
    });
    await pipeline.tick();
    pipeline.stop();
    pending.resolve(JUDGEMENT);
    await flush();

    expect(entries).toHaveLength(0);
  });

  it("임베딩 구성이 없으면 지금까지처럼 VLM 힌트로만 판정한다", async () => {
    const { pipeline, entries, requestEmbedding } = build({ vlm: CONFIG });
    await pipeline.tick();
    await flush();

    expect(requestEmbedding).not.toHaveBeenCalled();
    expect(entries[0].source).toBe("vlm");
    expect(entries[0].analysis.similarities).toBeUndefined();
  });

  it("임베딩 구성이 있으면 캡션을 임베딩해 5개 상태와 비교한다", async () => {
    const { pipeline, entries, requestEmbedding } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
    });
    await pipeline.tick();
    await flush();

    const prototypeTextCount = STATE_ORDER.reduce(
      (total, code) => total + prototypeTextsFor(code).length,
      0,
    );
    expect(requestEmbedding).toHaveBeenCalledTimes(2);
    // 프로토타입 변형 문장 전부(1회) + 캡션 1문장
    expect(requestEmbedding.mock.calls[0][1]).toHaveLength(prototypeTextCount);
    expect(requestEmbedding.mock.calls[1][1]).toEqual([JUDGEMENT.captionKo]);

    const entry = entries[0];
    expect(entry.source).toBe("vlm+embedding");
    expect(entry.analysis.similarities).toBeTruthy();
    expect(entry.analysis.state).toBe("S3");
    expect(entry.analysis.hold).toBe(false);
    expect(entry.analysis.hint).toBe("S3");
    expect(entry.analysis.basis).toContain("임베딩");
  });

  it("프로토타입 임베딩은 세션에서 최초 1회만 호출한다", async () => {
    const { pipeline, advance, requestEmbedding } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    // 1틱: 프로토타입(5) + 캡션(1) = 2회, 2틱: 캡션 1회만
    expect(requestEmbedding).toHaveBeenCalledTimes(3);
    expect(requestEmbedding.mock.calls[2][1]).toHaveLength(1);
  });

  it("VLM을 부를 때 프로토타입 임베딩을 응답 전에 병렬로 먼저 띄운다", async () => {
    const pending = deferred<VlmJudgement>();
    const { pipeline, requestEmbedding } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      request: () => pending.promise,
    });
    await pipeline.tick();

    // VLM 응답이 아직 안 왔는데도 프로토타입 변형 문장 임베딩은 이미 나가 있다(직렬이던 예전에는 0회).
    const prototypeTextCount = STATE_ORDER.reduce(
      (total, code) => total + prototypeTextsFor(code).length,
      0,
    );
    expect(requestEmbedding).toHaveBeenCalledTimes(1);
    expect(requestEmbedding.mock.calls[0][1]).toHaveLength(prototypeTextCount);

    pending.resolve(JUDGEMENT);
    await flush();

    // 응답이 온 뒤에는 캐시를 맞아 캡션 1문장만 임베딩한다(프로토타입 왕복이 더해지지 않는다).
    expect(requestEmbedding).toHaveBeenCalledTimes(2);
    expect(requestEmbedding.mock.calls[1][1]).toEqual([JUDGEMENT.captionKo]);
  });

  it("선로딩이 실패한 응답은 VLM 힌트로 폴백하고, 다음 틱에 다시 시도한다", async () => {
    let prototypeAttempts = 0;
    const { pipeline, entries, embeddingErrors, advance } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      requestEmbedding: async (_config, texts) => {
        if (texts.length > 1) {
          prototypeAttempts += 1;
          // 선로딩(첫 호출)만 실패시키고, 다음 틱의 재시도부터는 성공시킨다.
          if (prototypeAttempts === 1) throw new Error("프로토타입 임베딩 일시 오류");
          return texts.map((text) => axisVector(stateOfText(text), 0));
        }
        return [axisVector("S3")];
      },
    });
    await pipeline.tick();
    await flush();

    // 이번 응답은 예전과 같은 안전 폴백(VLM 힌트)으로 내보내고 오류를 알린다.
    expect(prototypeAttempts).toBe(1);
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("vlm");
    expect(entries[0].error).toContain("일시 오류");
    expect(embeddingErrors.at(-1)).toContain("일시 오류");

    // 다음 분석 주기에는 캐시가 비어 있어 다시 시도하고, 이번에는 임베딩 판정까지 간다.
    advance(3000);
    await pipeline.tick();
    await flush();
    expect(prototypeAttempts).toBe(2);
    expect(entries.at(-1)?.source).toBe("vlm+embedding");
    expect(embeddingErrors.at(-1)).toBeNull();
  });

  it("VLM 힌트와 임베딩 최상위가 다르면 판정 보류를 남긴다", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      requestEmbedding: async (_config, texts) =>
        texts.length === 1 && !prototypeTextsFor("S0").includes(texts[0])
          ? [axisVector("S2")]
          : texts.map((text) => axisVector(stateOfText(text), 0)),
    });
    await pipeline.tick();
    await flush();

    const entry = entries[0];
    // 임베딩 최상위는 S2지만, VLM이 S3(위험)라고 했으므로 표시는 위험한 쪽으로 올린다.
    expect(entry.analysis.embeddingTop).toBe("S2");
    expect(entry.analysis.state).toBe("S3");
    expect(entry.analysis.hint).toBe("S3");
    expect(entry.analysis.hold).toBe(true);
    expect(entry.analysis.basis).toContain("판정 보류");
    const log = toLiveLog(entry, "live-2-0");
    expect(log.hold).toBe(true);
    expect(log.stateHint).toBe("S3");
    expect(log.embeddingTop).toBe("S2");
    expect(log.similarities?.S2).toBeGreaterThan(0.5);
  });

  it("임베딩이 실패하면 그 응답은 VLM 힌트로 안전 폴백하고 오류를 알린다", async () => {
    const { pipeline, entries, embeddingErrors } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      requestEmbedding: async () => {
        throw new Error("임베딩 호출 실패 HTTP 500");
      },
    });
    await pipeline.tick();
    await flush();

    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("vlm");
    expect(entries[0].analysis.state).toBe("S3");
    expect(entries[0].error).toContain("500");
    expect(embeddingErrors.at(-1)).toContain("500");
  });

  it("VLM 자체가 실패하면 그 틱에는 아무것도 올리지 않고 캡션 임베딩도 부르지 않는다", async () => {
    const { pipeline, entries, requestEmbedding } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      request: async () => {
        throw new Error("HTTP 429");
      },
    });
    await pipeline.tick();
    await flush();

    expect(entries).toHaveLength(0);
    // 프로토타입은 VLM과 병렬로 미리 띄우지만(2026-12-02), 응답을 못 받았으므로 캡션 1문장은 부르지 않는다.
    expect(captionEmbeddingCalls(requestEmbedding)).toHaveLength(0);
  });

  it("VLM이 냄비를 못 찾으면 미탐지 한 건만 남기고 임베딩 판정을 돌리지 않는다", async () => {
    const { pipeline, entries, requestEmbedding } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      request: async () => NO_POT_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();

    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry.source).toBe("vlm");
    expect(entry.analysis.potPresent).toBe(false);
    expect(entry.analysis.risk).toBe(0);
    expect(entry.analysis.probs).toEqual({ S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 });
    // VLM이 실제로 본 장면 설명을 그대로 캡션으로 남긴다.
    expect(entry.analysis.captionKo).toBe(NO_POT_JUDGEMENT.captionKo);
    expect(entry.analysis.basis).toContain("미탐지");
    // 5단계 분류(캡션 임베딩)를 부르지 않는다. 프로토타입은 VLM과 병렬로 이미 띄워 둔 것뿐이다.
    expect(captionEmbeddingCalls(requestEmbedding)).toHaveLength(0);

    const log = toLiveLog(entry, "live-2-0");
    expect(log.potPresent).toBe(false);
  });

  it("미탐지 판정도 다음 VLM 응답 전까지 그대로 이어진다", async () => {
    const { pipeline, entries, advance } = build({
      vlm: CONFIG,
      request: async () => NO_POT_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();
    advance(1000);
    await pipeline.tick(); // 주기가 3초라 VLM은 아직 부르지 않고 직전 판정만 이어진다
    await flush();

    expect(entries).toHaveLength(2);
    const held = entries[1];
    // 미탐지는 VLM이 본 장면 설명을 그대로 이어 간다(휴리스틱 S0 문장으로 갈아타지 않는다).
    expect(held.source).toBe("vlm");
    expect(held.carried).toBe(true);
    expect(held.analysis.potPresent).toBe(false);
    expect(held.analysis.risk).toBe(0);
    expect(held.analysis.captionKo).toBe(NO_POT_JUDGEMENT.captionKo);
  });

  it("영상 재생 위치를 주면 t가 그 위치를 따른다(탐색 바와 같은 축)", async () => {
    const { pipeline, entries } = build({ vlm: null, videoSeconds: 7.4 });
    await pipeline.tick();
    expect(entries[0].t).toBe(7);
  });

  it("resetAnalyzer 뒤에도 세션 시계는 이어지고 판정은 다시 시작한다", async () => {
    const { pipeline, entries, advance } = build({ vlm: null });
    await pipeline.tick();
    advance(1000);
    pipeline.resetAnalyzer();
    advance(1000);
    await pipeline.tick();

    expect(entries.map((entry) => entry.t)).toEqual([0, 2]);
  });

  it("로그 한 줄에는 분석기 출처가 남는다", async () => {
    const { pipeline, entries } = build({ vlm: null });
    await pipeline.tick();
    const log = toLiveLog(entries[0], "live-1-0");
    expect(log.source).toBe("live");
    expect(log.analyzer).toBe("heuristic");
    expect(log.state).toBe(entries[0].analysis.state);
    expect(log.captionKo).toBe(entries[0].analysis.captionKo);
  });
});

describe("VLM 판정 유지(상태 깜박임 방지)", () => {
  it("VLM 응답 뒤 다음 응답 전까지는 휴리스틱 대신 그 판정을 이어 쓴다", async () => {
    const { pipeline, entries, advance } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      intervalMs: 1000,
      vlmIntervalMs: 3000,
    });
    await pipeline.tick(); // 첫 틱: VLM 응답이 올 때까지 아무 판정도 올리지 않는다
    await flush();
    const vlmEntry = entries[0];
    expect(vlmEntry.source).toBe("vlm+embedding");
    expect(vlmEntry.analysis.state).toBe("S3");

    advance(1000);
    await pipeline.tick(); // 다음 VLM 응답 전 중간 틱
    await flush();

    const held = entries[1];
    expect(held.carried).toBe(true);
    expect(held.source).toBe("vlm+embedding");
    // 이 프레임의 휴리스틱(잔잔한 화면 → S0)으로 갈아타지 않고, 판정 전체를 그대로 이어 쓴다.
    expect(held.analysis.state).toBe(vlmEntry.analysis.state);
    expect(held.analysis.risk).toBe(vlmEntry.analysis.risk);
    expect(held.analysis.confidence).toBe(vlmEntry.analysis.confidence);
    expect(held.analysis.probs).toEqual(vlmEntry.analysis.probs);
    expect(held.analysis.captionKo).toBe(vlmEntry.analysis.captionKo);
    expect(held.analysis.evidence).toEqual(vlmEntry.analysis.evidence);
    expect(held.analysis.basis).toBe(vlmEntry.analysis.basis);
    // 휴리스틱 항목은 하나도 없다(키가 있는 동안 화면에는 VLM 판정만 올라간다).
    expect(entries.filter((entry) => entry.source === "heuristic")).toHaveLength(0);
  });

  it("기본 설정(3초)에서는 VLM 호출 직전 틱도 휴리스틱으로 되돌아가지 않는다", async () => {
    const { pipeline, entries, advance } = build({ vlm: CONFIG });
    await pipeline.tick();
    await flush();
    expect(entries[0].analysis.state).toBe("S3");

    advance(3000);
    await pipeline.tick(); // 같은 틱에서 VLM을 다시 부르지만, 그 전에 이어 받은 판정을 남긴다
    const held = entries[1];
    expect(held.carried).toBe(true);
    expect(held.source).toBe("vlm");
    expect(held.analysis.state).toBe("S3");
    await flush();
  });

  it("VLM 호출이 실패하면 들고 있던 판정을 버리고 휴리스픽으로 바로 돌아간다", async () => {
    let calls = 0;
    const { pipeline, entries, errors, advance } = build({
      vlm: CONFIG,
      intervalMs: 1000,
      vlmIntervalMs: 1000,
      request: async () => {
        calls += 1;
        if (calls === 1) return JUDGEMENT;
        throw new Error("HTTP 500");
      },
    });
    await pipeline.tick();
    await flush();
    expect(entries.at(-1)!.analysis.state).toBe("S3");

    advance(1000);
    await pipeline.tick(); // 이 틱은 아직 S3을 이어 쓰고, 같은 틱의 VLM 호출이 실패한다
    await flush();
    expect(errors.at(-1)).toContain("500");
    expect(entries.at(-1)!.analysis.state).toBe("S3");

    advance(1000);
    await pipeline.tick(); // 실패 뒤 첫 틱: 휴리스틱 폴백
    await flush();
    const fallback = entries.at(-1)!;
    expect(fallback.source).toBe("heuristic");
    expect(fallback.carried).toBeUndefined();
    expect(fallback.analysis.state).not.toBe("S3");
  });

  it("reset()·resetAnalyzer()는 들고 있던 VLM 판정을 지우고 첫 응답을 다시 기다린다", async () => {
    const { pipeline, entries, advance } = build({
      vlm: CONFIG,
      intervalMs: 1000,
      vlmIntervalMs: 10000,
    });
    await pipeline.tick();
    await flush();
    expect(entries.at(-1)!.analysis.state).toBe("S3");

    // reset(): 들고 있던 판정을 지우고, 새 VLM 응답 전에는 휴리스틱을 올리지 않는다.
    const beforeReset = entries.length;
    pipeline.reset();
    advance(1000);
    await pipeline.tick();
    await flush();
    const afterReset = entries.slice(beforeReset);
    expect(afterReset).toHaveLength(1);
    expect(afterReset[0].source).toBe("vlm");
    expect(afterReset[0].carried).toBeUndefined();

    // resetAnalyzer도 같은 방식으로 지운다(탐색 바로 재생 위치를 옮길 때).
    const beforeSeek = entries.length;
    pipeline.resetAnalyzer();
    advance(1000);
    await pipeline.tick();
    await flush();
    const afterSeek = entries.slice(beforeSeek);
    expect(afterSeek).toHaveLength(1);
    expect(afterSeek[0].source).toBe("vlm");
    expect(afterSeek[0].carried).toBeUndefined();
    await flush();
  });
});

describe("기준 프레임(baseline) 비교", () => {
  const F1 = "data:image/jpeg;base64,RjE=";
  const F2 = "data:image/jpeg;base64,RjI=";
  const F3 = "data:image/jpeg;base64,RjM=";

  it("시작한 첫 프레임을 기준으로 잡고 화면에 알린다", async () => {
    const { pipeline, baselines } = build({ vlm: null, frames: [makeFrame(100, F1)] });
    await pipeline.tick();

    expect(pipeline.baseline).toBe(F1);
    expect(baselines).toEqual([F1]);
  });

  it("첫 매장은 한 장으로, 다음 매장부터는 기준 프레임을 함께 보낸다", async () => {
    const { pipeline, advance, request } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
    });
    await pipeline.tick(); // 첫 매장: 기준을 잡은 바로 그 프레임이라 비교할 것이 없다
    await flush();
    advance(3000);
    await pipeline.tick(); // 두 번째 매장: 기준 F1과 비교
    await flush();

    expect(request.mock.calls[0][2]).toBeNull();
    expect(request.mock.calls[1][2]).toBe(F1);
  });

  it("첫 응답이 '냄비 없음'이면 첫 pot_present=true 프레임으로 기준을 다시 잡는다", async () => {
    const replies: VlmJudgement[] = [NO_POT_JUDGEMENT, JUDGEMENT];
    const { pipeline, advance, request } = build({
      vlm: CONFIG,
      frames: [makeFrame(80, F1), makeFrame(120, F2), makeFrame(130, F3)],
      request: async () => replies.shift() ?? JUDGEMENT,
    });

    await pipeline.tick(); // F1: 책상 장면 → 미탐지. 이 화면은 기준이 되면 안 된다
    await flush();
    advance(3000);
    await pipeline.tick(); // F2: 냄비 확인 → 기준을 F2로
    await flush();
    advance(3000);
    await pipeline.tick(); // F3: 기준 F2와 비교
    await flush();

    expect(pipeline.baseline).toBe(F2);
    expect(request.mock.calls[2][2]).toBe(F2);
  });

  it("resetBaseline()은 다음 프레임을 새 기준으로 잡는다", async () => {
    const { pipeline, advance, request, baselines } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2), makeFrame(130, F3)],
    });
    await pipeline.tick();
    await flush();
    expect(pipeline.baseline).toBe(F1);

    pipeline.resetBaseline();
    expect(pipeline.baseline).toBeNull();
    expect(baselines.at(-1)).toBeNull();

    advance(3000);
    await pipeline.tick(); // F2가 새 기준이 된다
    await flush();
    expect(pipeline.baseline).toBe(F2);

    advance(3000);
    await pipeline.tick(); // F3은 새 기준 F2와 비교한다
    await flush();
    expect(request.mock.calls.at(-1)?.[2]).toBe(F2);
  });

  it("reset()은 기준도 지운다(모드를 바꿀 때)", async () => {
    const { pipeline, baselines } = build({ vlm: null, frames: [makeFrame(100, F1)] });
    await pipeline.tick();
    pipeline.reset();
    expect(pipeline.baseline).toBeNull();
    expect(baselines.at(-1)).toBeNull();
  });
});

describe("근거 없는 임베딩 S4 방지 (크림 붓기)", () => {
  const F1 = "data:image/jpeg;base64,RjE=";

  /**
   * 사용자가 본 오분류: VLM은 S0(연기 없음·냄비 바닥 정상)이라고 적었는데,
   * "냄비 안에 크림이 부어지고 있습니다" 캡션의 임베딩만 S4와 가까워 탄화 위험으로 튀었다.
   */
  const CREAM_JUDGEMENT: VlmJudgement = {
    state: "S0",
    risk: 10,
    confidence: 0.8,
    captionKo: "냄비 안에 크림이 부어지고 있습니다.",
    captionEn: "Cream is being poured into the pot.",
    evidence: {
      ...EVIDENCE_BY_STATE.S0,
      smoke: { present: false, color: "none" },
      potBottom: "normal",
    },
    potPresent: true,
  };

  it("연기·바닥 탄화 근거가 없으면 임베딩이 S4를 1등으로 뽑아도 S4로 표시하지 않는다", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(120, F1)], // 기준 비교 전 한 장 판정에서도 막는다
      request: async () => CREAM_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.source).toBe("vlm+embedding");
    expect(entry.analysis.state).not.toBe("S4");
    expect(entry.analysis.probs.S4).toBe(0);
    expect(entry.analysis.risk).toBeLessThan(85);
    expect(entry.analysis.basis).toContain("S4 제외");
    expect(entry.analysis.basis).toContain("연기");
    // 캡션은 VLM이 본 문장을 그대로 둔다(임베딩은 상태·확률만 바꿔다).
    expect(entry.analysis.captionKo).toBe("냄비 안에 크림이 부어지고 있습니다.");
  });

  it("연기가 보이는 응답은 S4를 막지 않는다", async () => {
    const smoking: VlmJudgement = {
      ...CREAM_JUDGEMENT,
      state: "S2",
      evidence: {
        ...EVIDENCE_BY_STATE.S4,
        smoke: { present: true, color: "gray" },
        potBottom: "darkening",
      },
    };
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(120, F1)],
      request: async () => smoking,
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();

    expect(entries.at(-1)!.analysis.state).toBe("S4");
  });

  it("연기가 없어도 바닥이 검어졌다(blackened)고 적혔으면 S4를 막지 않는다", async () => {
    const charred: VlmJudgement = {
      ...CREAM_JUDGEMENT,
      state: "S1",
      evidence: {
        ...EVIDENCE_BY_STATE.S4,
        smoke: { present: false, color: "none" },
        potBottom: "blackened",
      },
    };
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(120, F1)],
      request: async () => charred,
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();

    expect(entries.at(-1)!.analysis.state).toBe("S4");
  });

  it("VLM 스스로 S4라고 한 응답은 이 규칙에서 건드리지 않는다(기준 비교 가드가 따로 다룬다)", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(120, F1)],
      request: async () => SOOT_S4_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();

    expect(entries.at(-1)!.analysis.state).toBe("S4");
  });

  it("S4 제외 판단은 '연기 없음 + 바닥 정상 + VLM 비S4'일 때만 선다", () => {
    expect(ungroundedS4(CREAM_JUDGEMENT)).not.toBeNull();
    expect(
      ungroundedS4({
        ...CREAM_JUDGEMENT,
        evidence: { ...CREAM_JUDGEMENT.evidence, smoke: { present: true, color: "gray" } },
      }),
    ).toBeNull();
    expect(
      ungroundedS4({
        ...CREAM_JUDGEMENT,
        evidence: { ...CREAM_JUDGEMENT.evidence, potBottom: "darkening" },
      }),
    ).toBeNull();
    expect(ungroundedS4({ ...CREAM_JUDGEMENT, state: "S4" })).toBeNull();
    expect(ungroundedS4({ ...CREAM_JUDGEMENT, potPresent: false })).toBeNull();
  });
});

describe("기준 비교 중 S4 오탐 방지", () => {
  const F1 = "data:image/jpeg;base64,RjE=";
  const F2 = "data:image/jpeg;base64,RjI=";

  it("연기·바닥 변화 근거 없이 S4라고 하면 S2로 낮춘다", async () => {
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => SOOT_S4_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.source).toBe("vlm");
    expect(entry.analysis.state).toBe("S2");
    expect(entry.analysis.risk).toBeLessThan(85);
    expect(entry.analysis.basis).toContain("S4를 S2로 낮춤");
    expect(entry.analysis.hint).toBe("S4");
  });

  it("기준을 잡은 첫 매장(한 장 판정)에서는 낮추지 않는다", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1)],
      request: async () => SOOT_S4_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();

    expect(entries.at(-1)!.analysis.state).toBe("S4");
  });

  it("연기가 보이거나 바닥이 검어진 진짜 탄화는 그대로 둔다", async () => {
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => REAL_S4_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S4");
    expect(entry.analysis.basis).not.toContain("S4를 S2로 낮춤");
  });
});

describe("불투명 액체(생크림·소스) 탄화는 S4로 유지한다", () => {
  const F1 = "data:image/jpeg;base64,RjE=";
  const F2 = "data:image/jpeg;base64,RjI=";

  /**
   * 생크림이 바닥을 덮은 채 가장자리부터 갈색으로 눌어붙는 장면(2026-12-02 사용자 지적).
   * 바닥이 안 드러나 potBottom은 normal로 잡하고 연기도 약하지만, 표면·가장자리 갈변·눌어붙음이 보인다.
   */
  const CREAM_BROWNING_JUDGEMENT: VlmJudgement = {
    state: "S4",
    risk: 96,
    confidence: 0.85,
    captionKo: "생크림이 냄비 가장자리부터 갈색으로 눌어붙으며 타들어 가고 연기가 얇게 납니다.",
    captionEn: "The cream is browning and sticking to the rim of the pot, with thin smoke rising.",
    evidence: {
      ...EVIDENCE_BY_STATE.S4,
      smoke: { present: false, color: "none" },
      potBottom: "normal",
    },
    potPresent: true,
  };

  it("바닥이 가려져 potBottom이 normal이고 연기가 약해도, 캡션에 갈변·눌어붙음이 있으면 S2로 낮추지 않는다", async () => {
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => CREAM_BROWNING_JUDGEMENT,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S4");
    expect(entry.analysis.risk).toBeGreaterThanOrEqual(85);
    expect(entry.analysis.basis).toContain("S4 유지");
    expect(entry.analysis.basis).not.toContain("S4를 S2로 낮춤");
  });

  it("임베딩 판정도 갈변·눌어붙음 근거가 있으면 S4를 후보에서 빼지 않는다", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(100, F1)],
      request: async () => ({ ...CREAM_BROWNING_JUDGEMENT, state: "S2", risk: 60, confidence: 0.6 }),
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.source).toBe("vlm+embedding");
    expect(entry.analysis.state).toBe("S4");
    expect(entry.analysis.basis).not.toContain("S4 제외");
  });

  it("갈변·눌어붙음 단서 판별: 탄화 캡션은 인정하고, 바닥만 검다고 한 오탐 캡션은 인정하지 않는다", () => {
    for (const text of [
      "생크림이 가장자리부터 갈색으로 눌어붙고 수증기가 올라온다.",
      "우유가 바닥에 눌어붙어 누렇게 변했다.",
      "소스가 갈변하며 타들어 간다.",
      "The sauce is browning and sticking to the pot.",
    ]) {
      expect(hasBrowningEvidence(text)).toBe(true);
    }
    for (const text of [
      // 빈 냄비의 기존 그을음을 S4로 오탐하던 캡션(가드가 계속 S2로 낮춰야 한다)
      "냄비가 보이며 바닥이 검게 탄화되었습니다.",
      "A pot is visible and its bottom is blackened.",
      "냄비 안에 크림이 부어지고 있습니다.",
    ]) {
      expect(hasBrowningEvidence(text)).toBe(false);
    }
  });

  it("S4 제외 판단도 갈변·눌어붙음 캡션이면 서지 않는다", () => {
    expect(ungroundedS4({ ...CREAM_BROWNING_JUDGEMENT, state: "S2" })).toBeNull();
    // 갈변 단서가 없는 크림 붓기 캡션은 예전처럼 S4 후보에서 뺈다.
    expect(
      ungroundedS4({
        ...CREAM_BROWNING_JUDGEMENT,
        state: "S2",
        captionKo: "냄비 안에 크림이 부어지고 있습니다.",
        captionEn: "Cream is being poured into the pot.",
      }),
    ).not.toBeNull();
  });
});

describe("직전 끓음 이력 + 내벽 변화 가드", () => {
  const F1 = "data:image/jpeg;base64,RjE=";
  const F2 = "data:image/jpeg;base64,RjI=";
  const F3 = "data:image/jpeg;base64,RjM=";

  /**
   * 끓던 냄비의 물이 줄어 거품이 사라지고, 수면이 내려간 냄비 내벽에 눌어붙은 띠가 드러난 프레임.
   * VLM·임베딩은 "기포 없음"에 끌려 S0(안전)로 떨어뜨리기 쉽다(2026-12-02 사용자 지적).
   */
  const RESIDUE_S0_JUDGEMENT: VlmJudgement = {
    state: "S0",
    risk: 12,
    confidence: 0.7,
    captionKo: "거품은 거의 없고 액면이 잔잔하며, 냄비 안쪽 벽에 눌어붙은 띠가 드러났다.",
    captionEn: "There is almost no foam and the surface is calm, with a dried-on band visible on the inner wall of the pot.",
    evidence: {
      ...EVIDENCE_BY_STATE.S0,
      smoke: { present: false, color: "none" },
      potBottom: "normal",
    },
    potPresent: true,
  };

  /** 내벽 물때 자국만 말하고, 갈변·눌어붙음 낱말은 쓰지 않는 VLM S0 응답. */
  const WATERLINE_S0_JUDGEMENT: VlmJudgement = {
    ...RESIDUE_S0_JUDGEMENT,
    captionKo: "수면이 내려가 냄비 안쪽 벽에 물때 자국이 남아 있다.",
    captionEn: "The water level has dropped and a tide mark is left on the inner wall of the pot.",
  };

  /** 바닥에 원래 그을음이 있는 냄비를 처음부터 S4라고 적은 응답(끓음 이력 없는 오탐 모양). */
  const SOOT_INNER_WALL_S4: VlmJudgement = {
    ...SOOT_S4_JUDGEMENT,
    captionKo: "냄비가 보이며 바닥이 검게 탄화되었고 안쪽 벽에 물때 자국이 있다.",
    captionEn: "A pot is visible with a blackened bottom and tide marks on the inner wall.",
  };

  it("끓음(S3) 뒤 거품이 사라지고 내벽 눌어붙은 띠가 보이면 S0로 떨어뜨리지 않고 S4로 잇는다", async () => {
    const replies: VlmJudgement[] = [JUDGEMENT, RESIDUE_S0_JUDGEMENT];
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => replies.shift() ?? RESIDUE_S0_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S0"),
    });

    await pipeline.tick();
    await flush();
    expect(entries.at(-1)!.analysis.state).toBe("S3");

    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.source).toBe("vlm+embedding");
    // 임베딩·VLM 힌트는 S0지만, 끓음 이력 + 내벽 자국이므로 탄화(S4)로 잇는다.
    expect(entry.analysis.state).toBe("S4");
    expect(entry.analysis.hint).toBe("S0");
    expect(entry.analysis.risk).toBeGreaterThanOrEqual(95);
    expect(entry.analysis.probs.S4).toBeGreaterThan(entry.analysis.probs.S0);
    expect(entry.analysis.hold).toBe(false);
    expect(entry.analysis.basis).toContain("끓음(S2·S3)이 있었고");
    expect(entry.analysis.basis).toContain("S0 대신 S4로 이어 판정");
    expect(entry.analysis.captionKo).toBe(RESIDUE_S0_JUDGEMENT.captionKo);
  });

  it("끓음 이력이 없으면 같은 내벽 단서 캡션도 S0로 둔다", async () => {
    const { pipeline, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(120, F1)],
      request: async () => RESIDUE_S0_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S0"),
    });
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S0");
    expect(entry.analysis.basis).not.toContain("S4로 이어 판정");
  });

  it("끓음 이력 뒤 임베딩이 S4를 1등으로 뽑으면 근거 없는 S4로 빼지 않는다", async () => {
    const replies: VlmJudgement[] = [JUDGEMENT, WATERLINE_S0_JUDGEMENT];
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => replies.shift() ?? WATERLINE_S0_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S4"),
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S4");
    // 내벽 물때 자국은 갈변·눌어붙음 낱말이 없지만, 끓음 이력이 있으면 S4 후보에서 제외하지 않는다.
    expect(entry.analysis.basis).not.toContain("S4 제외");
    expect(entry.analysis.embeddingTop).toBe("S4");
  });

  it("수면 감소 자국만 적힌 응답도 끓음 이력이 있으면 S4 근거로 본다", () => {
    // 갈변·눌어붙음 낱말이 없어 예전에는 S4 후보에서 빠졌다.
    expect(ungroundedS4(WATERLINE_S0_JUDGEMENT)).not.toBeNull();
    expect(ungroundedS4(WATERLINE_S0_JUDGEMENT, { boiled: true })).toBeNull();
    // 끓음 이력이 없으면 예전처럼 뺀다(처음부터 그을린 냄비 오탐 방지).
    expect(ungroundedS4(WATERLINE_S0_JUDGEMENT, { boiled: false })).not.toBeNull();
    // '눌어붙음'이 적힌 캡션은 끓음 이력과 무관하게 기존 갈변 근거로 이미 인정된다.
    expect(ungroundedS4(RESIDUE_S0_JUDGEMENT, { boiled: false })).toBeNull();
  });

  it("끓음 이력 뒤 내벽 자국이 있는 정당한 S4는 기준 비교에서 S2로 깎지 않는다", async () => {
    const replies: VlmJudgement[] = [JUDGEMENT, SOOT_INNER_WALL_S4];
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => replies.shift() ?? SOOT_INNER_WALL_S4,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S4");
    expect(entry.analysis.basis).toContain("S4 유지");
    expect(entry.analysis.basis).not.toContain("S4를 S2로 낮춤");
  });

  it("끓음 이력이 없으면 내벽 자국이 적힌 초기 그을린 냄비 S4는 예전처럼 S2로 낮춘다", async () => {
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2)],
      request: async () => SOOT_INNER_WALL_S4,
    });
    await pipeline.tick();
    await flush();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S2");
    expect(entry.analysis.basis).toContain("S4를 S2로 낮춤");
  });

  it("reset()은 끓음 이력을 지운다(새 조리 세션)", async () => {
    const replies: VlmJudgement[] = [JUDGEMENT, RESIDUE_S0_JUDGEMENT];
    const { pipeline, advance, entries } = build({
      vlm: CONFIG,
      embedding: EMBEDDING_CONFIG,
      frames: [makeFrame(100, F1), makeFrame(120, F2), makeFrame(130, F3)],
      request: async () => replies.shift() ?? RESIDUE_S0_JUDGEMENT,
      requestEmbedding: fakeEmbedding("S0"),
    });
    await pipeline.tick();
    await flush();
    expect(entries.at(-1)!.analysis.state).toBe("S3");

    pipeline.reset();
    advance(3000);
    await pipeline.tick();
    await flush();

    const entry = entries.at(-1)!;
    expect(entry.analysis.state).toBe("S0");
    expect(entry.analysis.basis).not.toContain("S4로 이어 판정");
  });

  it("내벽·수면 감소 단서 판별: 잔여물 캡션은 인정하고 잔잔한 캡션은 인정하지 않는다", () => {
    for (const text of [
      "냄비 안쪽 벽에 눌어붙은 띠가 드러났다.",
      "수면이 내려가 냄비 안쪽 벽에 물때 자국이 남았다.",
      "액면이 낮아지면서 벽면에 갈색 띠가 보인다.",
      "The water level has dropped and a dried-on ring is visible on the inner wall.",
    ]) {
      expect(hasInnerWallResidueEvidence(text)).toBe(true);
    }
    for (const text of [
      "냄비 안에 크림이 부어지고 있습니다.",
      "물 표면이 잔잔하고 기포가 보이지 않습니다.",
      "거품이 테두리까지 차올랐다.",
    ]) {
      expect(hasInnerWallResidueEvidence(text)).toBe(false);
    }
  });
});
