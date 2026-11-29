import { describe, expect, it } from "vitest";

import { DEFAULT_SAMPLE_ID, MOCK_VIDEO, SAMPLES, findSample } from "@/lib/config";

describe("샘플 목록", () => {
  it("컷 전환 없는 단일 장면 세 개(예열·끓음·넘침)를 순서대로 둔다", () => {
    expect(SAMPLES.map((clip) => clip.id)).toEqual(["01_preheat", "02_boil", "03_overflow"]);
  });

  it("기본 선택은 넘침(03_overflow)이고 목록 안에 있다", () => {
    expect(DEFAULT_SAMPLE_ID).toBe("03_overflow");
    expect(findSample(DEFAULT_SAMPLE_ID)).toBeDefined();
  });

  it("모든 샘플은 public/samples 아래 mp4를 가리키고 라벨이 id로 시작한다", () => {
    for (const clip of SAMPLES) {
      expect(clip.path).toMatch(/^\/samples\/[a-z0-9_]+\.mp4$/);
      expect(clip.label.startsWith(clip.id)).toBe(true);
    }
  });

  it("02_boil은 모의 탭과 같은 끓는 물 클립을 다시 저장하지 않고 함께 쓴다", () => {
    expect(findSample("02_boil")?.path).toBe(MOCK_VIDEO.path);
    // 04_scorched처럼 여러 컷을 이어 붙이던 클립은 목록에서 뺐다(파일도 지웠다).
    expect(SAMPLES.map((clip) => clip.path)).not.toContain("/samples/04_scorched.mp4");
  });

  it("예열·끓음은 클립 전체를 덮는 구간 하나짜리 타임라인을 가진다", () => {
    const preheat = findSample("01_preheat");
    const boil = findSample("02_boil");

    expect(preheat?.expectedState).toBe("S1");
    expect(preheat?.durationSec).toBe(5.5);
    expect(preheat?.timeline).toHaveLength(1);
    expect(preheat?.timeline?.[0]).toMatchObject({ from: 0, to: 5.5, state: "S1", risk: 34 });

    expect(boil?.expectedState).toBe("S2");
    expect(boil?.durationSec).toBe(12.4);
    expect(boil?.timeline).toHaveLength(1);
    expect(boil?.timeline?.[0]).toMatchObject({ from: 0, to: 12.4, state: "S2", risk: 58 });
  });

  it("넘침(03_overflow)은 타임라인 없이 영상만 재생한다", () => {
    expect(findSample("03_overflow")?.timeline).toBeUndefined();
  });
});
