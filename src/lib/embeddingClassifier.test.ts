import { describe, expect, it, vi } from "vitest";

import { SOFTMAX_TAU, STATE_ORDER } from "@/lib/config";
import {
  PrototypeEmbeddingCache,
  classifyCaption,
  cosineSimilarity,
  prototypeTextFor,
  prototypeTextsFor,
  softmax,
  type PrototypeVectors,
} from "@/lib/embeddingClassifier";
import type { EmbeddingConfig } from "@/lib/embeddingClient";
import type { StateCode } from "@/lib/types";

/** 상태마다 다른 축을 쓰는 단순 프로토타입(테스트용 벡터). */
function axisPrototypes(): PrototypeVectors {
  const map = {} as PrototypeVectors;
  STATE_ORDER.forEach((code, index) => {
    const vector = new Array(5).fill(0);
    vector[index] = 1;
    map[code] = vector;
  });
  return map;
}

function near(code: StateCode, noise = 0.1): number[] {
  const index = STATE_ORDER.indexOf(code);
  const vector = new Array(5).fill(noise);
  vector[index] = 1;
  return vector;
}

const sumOf = (probs: Record<StateCode, number>) =>
  STATE_ORDER.reduce((total, code) => total + probs[code], 0);

describe("코사인 유사도", () => {
  it("같은 벡터는 1, 직교는 0이다", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 6);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 6);
  });

  it("0벡터나 차원이 다른 벡터는 0으로 둔다(예외를 던지지 않는다)", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
  });
});

describe("softmax", () => {
  it("확률 합이 1이 되고 순서를 유지한다", () => {
    const probs = softmax([0.2, 0.5, 0.1, 0.3, 0.0], SOFTMAX_TAU);
    expect(probs.reduce((total, value) => total + value, 0)).toBeCloseTo(1, 6);
    expect(probs[1]).toBeGreaterThan(probs[3]);
    expect(probs[3]).toBeGreaterThan(probs[0]);
  });

  it("τ가 작을수록 분포가 더 뾰족해진다", () => {
    const wide = softmax([0.2, 0.3, 0.1], 0.2);
    const sharp = softmax([0.2, 0.3, 0.1], 0.05);
    expect(sharp[1]).toBeGreaterThan(wide[1]);
  });
});

describe("의미 임베딩 판정", () => {
  it("캡션과 가장 가까운 프로토타입을 상태로 고른다", () => {
    const result = classifyCaption(near("S2"), axisPrototypes());

    expect(result.state).toBe("S2");
    expect(Object.keys(result.similarities).sort()).toEqual([...STATE_ORDER].sort());
    expect(result.similarities.S2).toBeGreaterThan(result.similarities.S0);
    expect(sumOf(result.probs)).toBeCloseTo(1, 3);
    expect(result.confidence).toBe(result.probs.S2);
    expect(result.hold).toBe(false);
  });

  it("상태별 위험도 가중치로 위험도를 만든다(안전 < 끓음 < 탄화)", () => {
    const safe = classifyCaption(near("S0"), axisPrototypes());
    const boiling = classifyCaption(near("S2"), axisPrototypes());
    const burnt = classifyCaption(near("S4"), axisPrototypes());

    expect(safe.risk).toBeLessThan(20);
    expect(boiling.risk).toBeGreaterThan(45);
    expect(boiling.risk).toBeLessThan(70);
    expect(burnt.risk).toBeGreaterThanOrEqual(90);
  });

  it("VLM 힌트와 최상위 상태가 다르면 판정 보류로 표시하고 두 후보를 함께 남긴다", () => {
    const result = classifyCaption(near("S1"), axisPrototypes(), { hint: "S2" });

    expect(result.state).toBe("S1");
    expect(result.hold).toBe(true);
    expect(result.basis).toContain("판정 보류");
    expect(result.basis).toContain("S1");
    expect(result.basis).toContain("S2");
  });

  it("판정 보류라도 위험한 후보(S3·S4)의 위험도를 낮춰 보이지 않는다", () => {
    // 캡션은 S4 쪽인데 VLM은 S2라고 한 경우 — 상한(79)을 적용하지 않는다.
    const result = classifyCaption(near("S4"), axisPrototypes(), { hint: "S2" });

    expect(result.hold).toBe(true);
    expect(result.risk).toBeGreaterThan(79);
  });

  it("둘 다 위험 단계가 아니면 판정 보류 시 위험도 상한을 적용한다", () => {
    // 가중치를 인위적으로 올려 상한이 걸리는지 본다(기본 가중치로는 도달하지 않는 구간).
    const result = classifyCaption(near("S2"), axisPrototypes(), {
      hint: "S1",
      weights: { S0: 0, S1: 0, S2: 0.9, S3: 0, S4: 0 },
    });

    expect(result.hold).toBe(true);
    expect(result.risk).toBe(79);
  });
});

describe("근거 없는 상태 제외", () => {
  it("S4를 빼면 남은 상태로 다시 판정하고 확률 합은 1로 유지한다", () => {
    const result = classifyCaption(near("S4"), axisPrototypes(), {
      hint: "S0",
      exclude: { states: ["S4"], reason: "연기 없음·바닥 정상이라 탄화 근거가 없음" },
    });

    expect(result.state).not.toBe("S4");
    expect(result.probs.S4).toBe(0);
    expect(sumOf(result.probs)).toBeCloseTo(1, 3);
    expect(result.basis).toContain("S4 제외");
    expect(result.basis).toContain("연기 없음");
    // 1위가 S4에서 S0으로 바뀌었으므로 S4 유사도는 그대로 남되 최종 판정에는 쓰이지 않는다.
    expect(result.similarities.S4).toBeGreaterThan(result.similarities.S0);
  });

  it("빼고 나서도 위험한 후보가 남아 있으면 위험도를 낮추지 않는다", () => {
    // 캡션이 S3에 가깝고 S4만 빠진 경우: 표시는 S3, 위험도는 그대로 높다.
    const result = classifyCaption([0.1, 0.1, 0.1, 1, 1.3], axisPrototypes(), {
      hint: "S2",
      exclude: { states: ["S4"], reason: "연기 없음" },
    });

    expect(result.state).toBe("S3");
    expect(result.risk).toBeGreaterThan(79);
  });

  it("다섯 상태를 모두 빼 달라는 요청은 무시한다", () => {
    const result = classifyCaption(near("S4"), axisPrototypes(), {
      exclude: { states: [...STATE_ORDER], reason: "전부" },
    });

    expect(result.state).toBe("S4");
    expect(result.probs.S4).toBeGreaterThan(0);
  });

  it("S0 기준 문장이 물뿐 아니라 크림·국물 같은 액체도 덮는다", () => {
    const variants = prototypeTextsFor("S0").join(" ");
    for (const word of ["액체", "크림", "국물"]) {
      expect(variants).toContain(word);
    }
  });

  it("S4 기준 문장이 물이 졸은 경우와 불투명 액체의 갈변·눌어붙음을 함께 덮는다", () => {
    // 2026-12-02 사용자 지적: S4 문장이 모두 '물이 졸고 바닥이 검게 탔다'뿐이라
    // "생크림이 갈색으로 눌어붙는다" 캡션이 S4에 붙지 않았다.
    const variants = prototypeTextsFor("S4").join(" ");
    for (const word of ["크림", "우유", "소스", "갈색", "눌어붙", "바닥을 덮"]) {
      expect(variants).toContain(word);
    }
    // 물이 졸아 바닥이 드러난 경우도 그대로 남아 있다.
    expect(variants).toContain("물이 거의 졸아");
    expect(variants).toContain("검은 연기");
  });

  it("S4 기준 문장이 수면 감소·내벽 눌어붙은 띠도 덮는다", () => {
    // 2026-12-02 보강: 물이 졸면 거품이 먼저 사라져 "기포 없음" 캡션이 S0로 끌려간다.
    // 수면이 내려간 냄비 안쪽 벽에 남은 눌어붙은 띠를 S4 문장이 덮어야 임베딩이 S4를 고를 수 있다.
    const variants = prototypeTextsFor("S4").join(" ");
    for (const word of ["수면이 내려", "안쪽 벽", "눌어붙은 띠"]) {
      expect(variants).toContain(word);
    }
    // 대표 문장(화면 표시용)도 같은 단서를 말한다.
    expect(prototypeTextFor("S4")).toContain("수면이 내려간 안쪽 벽");
    // 상태마다 3문장 규칙과 다른 상태의 문장은 그대로다.
    expect(prototypeTextsFor("S4")).toHaveLength(3);
    expect(prototypeTextsFor("S0").join(" ")).toContain("액체");
  });
});

describe("프로토타입 임베딩 캐시", () => {
  const CONFIG: EmbeddingConfig = {
    provider: "openai",
    model: "text-embedding-3-small",
    apiKey: "sk-test",
  };

  it("프로토타입 문장들은 최초 1회만 임베딩하고 상태별 평균을 만든다", async () => {
    const expectedCount = STATE_ORDER.reduce(
      (total, code) => total + prototypeTextsFor(code).length,
      0,
    );
    // 상태마다 다른 축의 단위 벡터를 돌려주면, 센트로이드도 그 축을 가리켜야 한다.
    const axisOf = (text: string) => {
      const code = STATE_ORDER.find((item) => prototypeTextsFor(item).includes(text));
      if (!code) throw new Error("unknown prototype text");
      const vector = new Array(5).fill(0);
      vector[STATE_ORDER.indexOf(code)] = 1;
      return vector;
    };
    const request = vi.fn(async (_config: EmbeddingConfig, texts: string[]) =>
      texts.map((text) => axisOf(text)),
    );
    const cache = new PrototypeEmbeddingCache(request);

    const first = await cache.get(CONFIG);
    const second = await cache.get(CONFIG);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]).toHaveLength(expectedCount);
    expect(request.mock.calls[0][1][0]).toBe(prototypeTextsFor("S0")[0]);
    expect(first.S2[2]).toBeCloseTo(1, 6);
    expect(first.S2[0]).toBeCloseTo(0, 6);
    expect(second).toBe(first);
    expect(cache.has(CONFIG)).toBe(true);
    // 상태마다 변형 문장 3개(대표 문장은 화면 표시용으로 따로 있다).
    for (const code of STATE_ORDER) {
      expect(prototypeTextsFor(code)).toHaveLength(3);
      expect(prototypeTextFor(code).length).toBeGreaterThan(0);
    }
  });

  it("제공자·모델이 다르면 따로 임베딩한다", async () => {
    const request = vi.fn(async (_config: EmbeddingConfig, texts: string[]) =>
      texts.map(() => [1, 0, 0, 0, 0]),
    );
    const cache = new PrototypeEmbeddingCache(request);

    await cache.get(CONFIG);
    await cache.get({ ...CONFIG, provider: "gemini", model: "text-embedding-004" });

    expect(request).toHaveBeenCalledTimes(2);
  });

  it("실패한 호출은 캐시에 남기지 않고 다음에 다시 시도한다", async () => {
    let attempt = 0;
    const request = vi.fn(async (_config: EmbeddingConfig, texts: string[]) => {
      attempt += 1;
      if (attempt === 1) throw new Error("HTTP 500");
      return texts.map(() => [1, 0, 0, 0, 0]);
    });
    const cache = new PrototypeEmbeddingCache(request);

    await expect(cache.get(CONFIG)).rejects.toThrow("500");
    expect(cache.has(CONFIG)).toBe(false);
    await expect(cache.get(CONFIG)).resolves.toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
  });
});
