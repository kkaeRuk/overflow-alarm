// ROI는 항상 정규화 좌표(0~1)로 다룬다. 픽셀 좌표는 화면에 그릴 때만 계산한다.

import { MIN_ROI_SIZE } from "./config";
import type { RoiRect } from "./types";
import { clamp } from "./util";

export type CornerHandle = "nw" | "ne" | "sw" | "se";

/** 범위를 벗어난 ROI를 0~1 안으로 밀어 넣고 최소 크기를 보장한다. */
export function normalizeRoi(roi: RoiRect): RoiRect {
  const w = clamp(roi.w, MIN_ROI_SIZE, 1);
  const h = clamp(roi.h, MIN_ROI_SIZE, 1);
  return {
    x: clamp(roi.x, 0, 1 - w),
    y: clamp(roi.y, 0, 1 - h),
    w,
    h,
  };
}

/** 두 점을 잡고 끈 결과를 사각형으로 만든다(어느 방향으로 끌어도 동작). */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number): RoiRect {
  return normalizeRoi({
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    w: Math.abs(ax - bx),
    h: Math.abs(ay - by),
  });
}

export function moveRoi(roi: RoiRect, dx: number, dy: number): RoiRect {
  return normalizeRoi({ ...roi, x: roi.x + dx, y: roi.y + dy });
}

export function resizeRoi(roi: RoiRect, handle: CornerHandle, dx: number, dy: number): RoiRect {
  let left = roi.x;
  let top = roi.y;
  let right = roi.x + roi.w;
  let bottom = roi.y + roi.h;

  if (handle === "nw" || handle === "sw") {
    left = clamp(left + dx, 0, right - MIN_ROI_SIZE);
  }
  if (handle === "ne" || handle === "se") {
    right = clamp(right + dx, left + MIN_ROI_SIZE, 1);
  }
  if (handle === "nw" || handle === "ne") {
    top = clamp(top + dy, 0, bottom - MIN_ROI_SIZE);
  }
  if (handle === "sw" || handle === "se") {
    bottom = clamp(bottom + dy, top + MIN_ROI_SIZE, 1);
  }

  return normalizeRoi({ x: left, y: top, w: right - left, h: bottom - top });
}

export function roiEquals(a: RoiRect, b: RoiRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-4 &&
    Math.abs(a.y - b.y) < 1e-4 &&
    Math.abs(a.w - b.w) < 1e-4 &&
    Math.abs(a.h - b.h) < 1e-4
  );
}

export function describeRoi(roi: RoiRect): string {
  return `x ${Math.round(roi.x * 100)}% · y ${Math.round(roi.y * 100)}% · ${Math.round(
    roi.w * 100,
  )}% × ${Math.round(roi.h * 100)}%`;
}
