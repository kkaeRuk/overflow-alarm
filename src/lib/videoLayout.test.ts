import { describe, expect, it } from "vitest";

import {
  FALLBACK_VIDEO_SIZE,
  displayAspect,
  fitVideoBox,
  isQuarterTurn,
  normalizedFromScreenOffset,
  type Size,
} from "@/lib/videoLayout";

const LANDSCAPE_16_9: Size = { width: 1280, height: 720 };
const PORTRAIT_9_16: Size = { width: 720, height: 1280 };
const LANDSCAPE_4_3: Size = { width: 640, height: 480 };
const PORTRAIT_3_4: Size = { width: 480, height: 640 };
const UNKNOWN: Size = { width: 0, height: 0 };

/** 회전한 요소가 화면에서 차지하는 외곽(가로×세로). */
function rotatedBounds(box: { width: number; height: number }, rotation: number) {
  return isQuarterTurn(rotation)
    ? { width: box.height, height: box.width }
    : { width: box.width, height: box.height };
}

describe("displayAspect", () => {
  it("회전이 없으면 원본 비율, 90°·270°에서는 뒤집힌 비율이다", () => {
    expect(displayAspect(LANDSCAPE_16_9, 0)).toBeCloseTo(16 / 9, 6);
    expect(displayAspect(LANDSCAPE_16_9, 180)).toBeCloseTo(16 / 9, 6);
    expect(displayAspect(LANDSCAPE_16_9, 90)).toBeCloseTo(9 / 16, 6);
    expect(displayAspect(LANDSCAPE_16_9, 270)).toBeCloseTo(9 / 16, 6);
  });

  it("세로로 들어온 웹캠 스트림은 90°에서 가로가 된다", () => {
    expect(displayAspect(PORTRAIT_9_16, 0)).toBeCloseTo(9 / 16, 6);
    expect(displayAspect(PORTRAIT_9_16, 90)).toBeCloseTo(16 / 9, 6);
  });

  it("4:3 카메라도 회전하면 3:4가 된다", () => {
    expect(displayAspect(LANDSCAPE_4_3, 0)).toBeCloseTo(4 / 3, 6);
    expect(displayAspect(LANDSCAPE_4_3, 90)).toBeCloseTo(3 / 4, 6);
    expect(displayAspect(PORTRAIT_3_4, 270)).toBeCloseTo(4 / 3, 6);
  });

  it("원본 크기를 아직 못 읽었으면 16:9(회전 시 9:16)로 본다", () => {
    expect(displayAspect(UNKNOWN, 0)).toBeCloseTo(
      FALLBACK_VIDEO_SIZE.width / FALLBACK_VIDEO_SIZE.height,
      6,
    );
    expect(displayAspect(UNKNOWN, 90)).toBeCloseTo(
      FALLBACK_VIDEO_SIZE.height / FALLBACK_VIDEO_SIZE.width,
      6,
    );
  });
});

describe("fitVideoBox", () => {
  const containers: Size[] = [
    { width: 1095, height: 616 }, // 데스크톱 가로 칸
    { width: 402, height: 715 }, // 데스크톱 세로 칸
    { width: 360, height: 640 }, // 폰 화면
  ];
  const videos = [LANDSCAPE_16_9, PORTRAIT_9_16, LANDSCAPE_4_3, PORTRAIT_3_4];

  it("어떤 비율·회전에서도 영상은 칸 안에 온전히 들어간다(잘림 없음)", () => {
    for (const container of containers) {
      for (const video of videos) {
        for (const rotation of [0, 90, 180, 270]) {
          const box = fitVideoBox(container, video, rotation);
          const bounds = rotatedBounds(box, rotation);
          const where = `${video.width}x${video.height} @${rotation}° in ${container.width}x${container.height}`;
          expect(bounds.width, where).toBeLessThanOrEqual(container.width + 0.001);
          expect(bounds.height, where).toBeLessThanOrEqual(container.height + 0.001);
        }
      }
    }
  });

  it("칸을 가득 채운다(한쪽 변이 칸에 닿는다)", () => {
    for (const container of containers) {
      for (const video of videos) {
        for (const rotation of [0, 90, 180, 270]) {
          const box = fitVideoBox(container, video, rotation);
          const bounds = rotatedBounds(box, rotation);
          const where = `${video.width}x${video.height} @${rotation}°`;
          const fill = Math.max(bounds.width / container.width, bounds.height / container.height);
          expect(fill, where).toBeCloseTo(1, 6);
        }
      }
    }
  });

  it("찌그러지지 않는다(영상 사각형의 비율이 원본과 같다)", () => {
    for (const video of videos) {
      const box = fitVideoBox({ width: 1000, height: 700 }, video, 90);
      expect(box.width / box.height).toBeCloseTo(video.width / video.height, 6);
    }
  });

  it("칸 중앙에 놓인다", () => {
    const container = { width: 402, height: 715 };
    const box = fitVideoBox(container, PORTRAIT_9_16, 90);
    expect(box.left + box.width / 2).toBeCloseTo(container.width / 2, 6);
    expect(box.top + box.height / 2).toBeCloseTo(container.height / 2, 6);
  });

  it("칸 크기를 아직 못 쟀으면 0으로 두어 컴포넌트가 100%로 그리게 한다", () => {
    const box = fitVideoBox({ width: 0, height: 0 }, LANDSCAPE_16_9, 0);
    expect(box).toEqual({ left: 0, top: 0, width: 0, height: 0 });
  });
});

describe("normalizedFromScreenOffset", () => {
  const box = { width: 715, height: 402 };

  /** 영상 기준 좌표를 화면 오프셋으로 옮긴다(CSS 회전과 같은 방향). */
  function toScreenOffset(point: { x: number; y: number }, rotation: number) {
    const rad = (rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = (point.x - 0.5) * box.width;
    const ly = (point.y - 0.5) * box.height;
    return { x: lx * cos - ly * sin, y: lx * sin + ly * cos };
  }

  it("어느 회전에서든 포인터 위치가 영상 좌표로 정확히 되돌아온다", () => {
    const samples = [
      { x: 0.1, y: 0.15 },
      { x: 0.5, y: 0.5 },
      { x: 0.82, y: 0.31 },
      { x: 0.25, y: 0.9 },
    ];
    for (const rotation of [0, 90, 180, 270]) {
      for (const point of samples) {
        const back = normalizedFromScreenOffset(toScreenOffset(point, rotation), box, rotation);
        expect(back.x).toBeCloseTo(point.x, 6);
        expect(back.y).toBeCloseTo(point.y, 6);
      }
    }
  });

  it("90°에서는 영상의 왼쪽 위 모서리가 화면 오른쪽 위로 간다", () => {
    const offset = toScreenOffset({ x: 0, y: 0 }, 90);
    expect(offset.x).toBeGreaterThan(0);
    expect(offset.y).toBeLessThan(0);
  });

  it("크기를 못 잰 사각형이면 0,0을 돌려준다", () => {
    expect(normalizedFromScreenOffset({ x: 10, y: 10 }, { width: 0, height: 0 }, 90)).toEqual({
      x: 0,
      y: 0,
    });
  });
});
