import { describe, expect, it } from "vitest";

import { MIN_ROI_SIZE } from "@/lib/config";
import { describeRoi, moveRoi, normalizeRoi, rectFromPoints, resizeRoi } from "@/lib/roi";

describe("ROI 좌표", () => {
  it("두 점을 어느 방향으로 끌어도 같은 사각형이 된다", () => {
    expect(rectFromPoints(0.8, 0.7, 0.2, 0.1)).toEqual(rectFromPoints(0.2, 0.1, 0.8, 0.7));
  });

  it("ROI를 밖으로 밀어도 0~1 안에 남는다", () => {
    const moved = moveRoi({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, -5, -5);
    expect(moved.x).toBe(0);
    expect(moved.y).toBe(0);
    expect(moved.x + moved.w).toBeLessThanOrEqual(1);
  });

  it("크기를 줄여도 최소 크기 아래로 내려가지 않는다", () => {
    const resized = resizeRoi({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, "se", -5, -5);
    expect(resized.w).toBeGreaterThanOrEqual(MIN_ROI_SIZE);
    expect(resized.h).toBeGreaterThanOrEqual(MIN_ROI_SIZE);
  });

  it("화면 밖으로 나간 사각형은 안으로 밀어 넣는다", () => {
    const normalized = normalizeRoi({ x: 0.9, y: 0.9, w: 0.4, h: 0.4 });
    expect(normalized.x + normalized.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(normalized.y + normalized.h).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("기본 ROI(중앙 60%×60%)를 읽을 수 있는 문장으로 만든다", () => {
    expect(describeRoi({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 })).toBe("x 20% · y 20% · 60% × 60%");
  });
});
