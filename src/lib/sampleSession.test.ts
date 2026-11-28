import { describe, expect, it } from "vitest";

import { findSample } from "@/lib/config";
import { buildSampleFrame, sampleDuration, sampleSegmentAt } from "@/lib/sampleSession";

const scorched = findSample("04_scorched");

describe("04_scorched 샘플 타임라인", () => {
  it("샘플 목록에 물 증발·냄비 탐 클립이 있고 길이는 16초이다", () => {
    expect(scorched).toBeDefined();
    expect(scorched?.expectedState).toBe("S4");
    expect(scorched?.path).toBe("/samples/04_scorched.mp4");
    expect(scorched && sampleDuration(scorched)).toBe(16);
    expect(scorched?.label).toContain("물 증발");
  });

  it("끓음(S2) → 졸아듦(S2) → 눌어붙음(S4) → 탄화(S4) 순서로 단계가 바뀐다", () => {
    if (!scorched) throw new Error("04_scorched 샘플이 없다");
    expect(sampleSegmentAt(scorched, 0)?.state).toBe("S2");
    expect(sampleSegmentAt(scorched, 7)?.state).toBe("S2");
    expect(sampleSegmentAt(scorched, 9)?.state).toBe("S4");
    expect(sampleSegmentAt(scorched, 13)?.state).toBe("S4");
    expect(sampleSegmentAt(scorched, 15)?.state).toBe("S4");
  });

  it("위험도가 60대 → 70대 → 80대 → 90대 순으로 올라간다", () => {
    if (!scorched) throw new Error("04_scorched 샘플이 없다");
    for (let t = 0; t < 6; t += 1) {
      const risk = buildSampleFrame(scorched, t)?.judgement.risk ?? 0;
      expect(risk).toBeGreaterThanOrEqual(55);
      expect(risk).toBeLessThan(70);
    }
    for (let t = 6; t < 9; t += 1) {
      const risk = buildSampleFrame(scorched, t)?.judgement.risk ?? 0;
      expect(risk).toBeGreaterThanOrEqual(70);
      expect(risk).toBeLessThan(85);
    }
    for (let t = 9; t < 13; t += 1) {
      expect(buildSampleFrame(scorched, t)?.judgement.risk ?? 0).toBeGreaterThanOrEqual(80);
    }
    for (let t = 13; t < 16; t += 1) {
      expect(buildSampleFrame(scorched, t)?.judgement.risk ?? 0).toBeGreaterThanOrEqual(90);
    }
  });

  it("구간마다 문장이 다르고, 후반에는 탄화·연기를 말한다", () => {
    if (!scorched) throw new Error("04_scorched 샘플이 없다");
    const early = buildSampleFrame(scorched, 2);
    const middle = buildSampleFrame(scorched, 10);
    const late = buildSampleFrame(scorched, 14);

    expect(early?.log.captionKo).toContain("끓");
    expect(middle?.log.captionKo).toContain("눌어붙");
    expect(middle?.log.evidence.smoke.present).toBe(true);
    expect(middle?.log.evidence.potBottom).toBe("darkening");
    expect(late?.log.captionKo).toContain("탄화");
    expect(late?.log.evidence.potBottom).toBe("blackened");
    expect(early?.log.captionKo).not.toBe(late?.log.captionKo);
  });

  it("로그 id는 클립별로 구분되고 같은 초는 같은 id를 쓴다", () => {
    if (!scorched) throw new Error("04_scorched 샘플이 없다");
    expect(buildSampleFrame(scorched, 3)?.log.id).toBe("sample-04_scorched-3");
    expect(buildSampleFrame(scorched, 3)?.log.id).toBe(buildSampleFrame(scorched, 3)?.log.id);
  });

  it("타임라인이 없는 클립은 모의 판정을 만들지 않는다", () => {
    const overflow = findSample("03_overflow");
    expect(overflow).toBeDefined();
    if (!overflow) return;
    expect(buildSampleFrame(overflow, 1)).toBeNull();
  });
});
