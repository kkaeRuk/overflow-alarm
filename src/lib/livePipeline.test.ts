import { describe, expect, it, vi } from "vitest";

import type { SampledFrame } from "@/lib/frame";
import { LivePipeline, toLiveLog, type LiveEntry } from "@/lib/livePipeline";
import { EVIDENCE_BY_STATE } from "@/lib/mockSession";
import type { VlmConfig, VlmJudgement } from "@/lib/vlmClient";

const CONFIG: VlmConfig = { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test" };

function makeFrame(value = 120): SampledFrame {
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
    dataUrl: "data:image/jpeg;base64,QUJD",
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
  request?: () => Promise<VlmJudgement>;
  onVlmError?: (message: string | null) => void;
}) {
  const entries: LiveEntry[] = [];
  const errors: Array<string | null> = [];
  let now = 0;
  const request = vi.fn(options.request ?? (async () => JUDGEMENT));
  const pipeline = new LivePipeline({
    getFrame: () => (options.frames ? options.frames.shift() ?? null : makeFrame()),
    getVlm: () => options.vlm ?? null,
    onEntry: (entry) => entries.push(entry),
    onVlmError: (message) => {
      errors.push(message);
      options.onVlmError?.(message);
    },
    now: () => now,
    request,
  });
  return {
    pipeline,
    entries,
    errors,
    request,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("실시간 분석 파이프라인", () => {
  it("1초마다 휴리스틱 결과를 한 건씩 남긴다", async () => {
    const { pipeline, entries, advance } = build({ vlm: null });
    await pipeline.tick();
    advance(1000);
    await pipeline.tick();

    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.t)).toEqual([0, 1]);
    expect(entries.every((entry) => entry.source === "heuristic")).toBe(true);
    expect(entries[0].latencyMs).toBeNull();
  });

  it("VLM이 설정되면 호출해 VLM 항목을 덧붙인다", async () => {
    const { pipeline, entries, request } = build({ vlm: CONFIG });
    await pipeline.tick();
    await flush();

    expect(request).toHaveBeenCalledTimes(1);
    expect(entries).toHaveLength(2);
    expect(entries[0].source).toBe("heuristic");
    expect(entries[1].source).toBe("vlm");
    expect(entries[1].analysis.state).toBe("S3");
    expect(entries[1].latencyMs).not.toBeNull();
  });

  it("2.5초 안에는 VLM을 다시 부르지 않는다", async () => {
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

  it("VLM 실패는 휴리스틱을 유지하고 오류만 알린다", async () => {
    const { pipeline, entries, errors } = build({
      vlm: CONFIG,
      request: async () => {
        throw new Error("HTTP 429");
      },
    });
    await pipeline.tick();
    await flush();

    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("heuristic");
    expect(errors.at(-1)).toContain("429");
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

    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe("heuristic");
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
