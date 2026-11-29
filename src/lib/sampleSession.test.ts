import { describe, expect, it } from "vitest";

import { findSample } from "@/lib/config";
import { buildSampleFrame, sampleDuration, sampleSegmentAt } from "@/lib/sampleSession";

const preheat = findSample("01_preheat");
const boil = findSample("02_boil");

describe("01_preheat 샘플 타임라인", () => {
  it("목록에 예열 단일 컷 클립이 있고 길이는 5.5초이다", () => {
    expect(preheat).toBeDefined();
    expect(preheat?.expectedState).toBe("S1");
    expect(preheat?.path).toBe("/samples/01_preheat.mp4");
    expect(preheat && sampleDuration(preheat)).toBe(5.5);
    expect(preheat?.label).toContain("예열");
  });

  it("구간이 하나라 재생 위치가 어디든 S1(예열)로 판정한다", () => {
    if (!preheat) throw new Error("01_preheat 샘플이 없다");
    for (const t of [0, 1, 2.5, 4, 5]) {
      expect(sampleSegmentAt(preheat, t)?.state).toBe("S1");
      expect(buildSampleFrame(preheat, t)?.judgement.state).toBe("S1");
    }
  });

  it("위험도는 30대(중심 34 ± 흔들림)에 머문다", () => {
    if (!preheat) throw new Error("01_preheat 샘플이 없다");
    for (let t = 0; t < 5.5; t += 1) {
      const risk = buildSampleFrame(preheat, t)?.judgement.risk ?? 0;
      expect(risk).toBeGreaterThanOrEqual(29);
      expect(risk).toBeLessThanOrEqual(39);
    }
  });

  it("캡션은 냄비 바닥에서 올라오는 기포를 관찰 문장으로 말한다", () => {
    if (!preheat) throw new Error("01_preheat 샘플이 없다");
    const frame = buildSampleFrame(preheat, 2);
    expect(frame?.log.captionKo).toContain("기포");
    expect(frame?.log.captionKo).not.toContain("%");
    expect(frame?.log.evidence.bubbles).toEqual({ size: "small", density: "sparse" });
    expect(frame?.log.evidence.smoke.present).toBe(false);
  });

  it("로그 id는 클립별로 구분되고 같은 초는 같은 id를 쓴다", () => {
    if (!preheat) throw new Error("01_preheat 샘플이 없다");
    expect(buildSampleFrame(preheat, 3)?.log.id).toBe("sample-01_preheat-3");
    expect(buildSampleFrame(preheat, 3)?.log.id).toBe(buildSampleFrame(preheat, 3)?.log.id);
  });
});

describe("02_boil 샘플 타임라인", () => {
  it("모의 탭과 같은 12.4초 클립을 S2(팔팔 끓음)로 판정한다", () => {
    if (!boil) throw new Error("02_boil 샘플이 없다");
    expect(boil.expectedState).toBe("S2");
    expect(sampleDuration(boil)).toBe(12.4);
    expect(buildSampleFrame(boil, 6)?.judgement.state).toBe("S2");
  });

  it("위험도는 50대(중심 58 ± 흔들림)이고 캡션이 끓는 물을 말한다", () => {
    if (!boil) throw new Error("02_boil 샘플이 없다");
    for (let t = 0; t < 12.4; t += 1) {
      const frame = buildSampleFrame(boil, t);
      expect(frame?.judgement.risk ?? 0).toBeGreaterThanOrEqual(53);
      expect(frame?.judgement.risk ?? 0).toBeLessThanOrEqual(63);
    }
    expect(buildSampleFrame(boil, 8)?.log.captionKo).toContain("팔팔");
  });
});

describe("타임라인이 없는 샘플", () => {
  it("03_overflow는 모의 판정을 만들지 않는다", () => {
    const overflow = findSample("03_overflow");
    expect(overflow).toBeDefined();
    if (!overflow) return;
    expect(buildSampleFrame(overflow, 1)).toBeNull();
  });
});
