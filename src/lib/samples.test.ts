import { describe, expect, it } from "vitest";

import { DEFAULT_SAMPLE_ID, SAMPLES, findSample } from "@/lib/config";

describe("샘플 목록", () => {
  it("핵심 두 개(넘침·탄화)만 남긴다", () => {
    expect(SAMPLES.map((clip) => clip.id)).toEqual(["03_overflow", "04_scorched"]);
  });

  it("기본 선택은 넘침(03_overflow)이고 목록 안에 있다", () => {
    expect(DEFAULT_SAMPLE_ID).toBe("03_overflow");
    expect(findSample(DEFAULT_SAMPLE_ID)).toBeDefined();
  });

  it("모든 샘플은 public/samples 아래 서로 다른 mp4를 가리킨다", () => {
    const paths = SAMPLES.map((clip) => clip.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const clip of SAMPLES) {
      expect(clip.path).toMatch(/^\/samples\/[0-9]{2}_[a-z_]+\.mp4$/);
      expect(clip.label.startsWith(clip.id)).toBe(true);
    }
  });

  it("탄화(04_scorched)만 모의 타임라인을 가진다", () => {
    expect(findSample("04_scorched")?.timeline?.length).toBeGreaterThan(0);
    expect(findSample("03_overflow")?.timeline).toBeUndefined();
  });
});
