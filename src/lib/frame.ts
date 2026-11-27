// <video>에서 프레임을 꺼내는 유틸. 설계서 §3.4 (A)~(C)의 앞단.
// - 장변 640px로 리사이즈한 canvas에 그린 뒤
// - ROI만 잘라 (1) ImageData(모션 계산용, 3단계) (2) JPEG dataUrl(VLM 입력용) 을 만든다.
// 실제 추론은 3단계에서 붙는다. 이 파일은 프레임을 꺼내는 일까지만 한다.

import { FRAME } from "./config";
import type { RoiRect } from "./types";
import { clamp } from "./util";

export interface SampledFrame {
  /** ROI 크롭 JPEG(장변 512px, quality 0.8) dataUrl */
  dataUrl: string;
  /** ROI 크롭 픽셀(모션 계산용) */
  imageData: ImageData;
  /** video.currentTime 기준 ms */
  t: number;
  width: number;
  height: number;
}

export interface FrameSampler {
  stop: () => void;
}

let baseCanvas: HTMLCanvasElement | null = null;
let cropCanvas: HTMLCanvasElement | null = null;

function getCanvas(existing: HTMLCanvasElement | null, width: number, height: number): HTMLCanvasElement {
  const canvas = existing ?? document.createElement("canvas");
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}

/**
 * 영상에서 ROI 크롭 한 장을 꺼낸다.
 * 영상이 아직 준비되지 않았거나(readyState < 2) 캔버스 읽기가 막히면 null을 돌려준다.
 */
export function grabFrame(video: HTMLVideoElement | null, roi: RoiRect): SampledFrame | null {
  if (typeof document === "undefined" || !video) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;

  // 1) 장변이 baseLongSide가 되도록 축소해 그린다.
  const baseScale = FRAME.baseLongSide / Math.max(vw, vh);
  const bw = Math.max(1, Math.round(vw * baseScale));
  const bh = Math.max(1, Math.round(vh * baseScale));

  const base = getCanvas(baseCanvas, bw, bh);
  baseCanvas = base;
  const baseCtx = base.getContext("2d", { willReadFrequently: true });
  if (!baseCtx) return null;
  baseCtx.drawImage(video, 0, 0, bw, bh);

  // 2) 정규화 ROI → 픽셀 사각형
  const sx = clamp(Math.round(roi.x * bw), 0, bw - 1);
  const sy = clamp(Math.round(roi.y * bh), 0, bh - 1);
  const sw = clamp(Math.round(roi.w * bw), 1, bw - sx);
  const sh = clamp(Math.round(roi.h * bh), 1, bh - sy);

  let imageData: ImageData;
  try {
    imageData = baseCtx.getImageData(sx, sy, sw, sh);
  } catch {
    // 다른 출처(cross-origin) 영상이면 캔버스가 오염되어 읽을 수 없다.
    return null;
  }

  // 3) VLM 입력용: 장변 512px 이하로 한 번 더 줄여 JPEG로 만든다.
  const outScale = Math.min(1, FRAME.roiLongSide / Math.max(sw, sh));
  const ow = Math.max(1, Math.round(sw * outScale));
  const oh = Math.max(1, Math.round(sh * outScale));
  const crop = getCanvas(cropCanvas, ow, oh);
  cropCanvas = crop;
  const cropCtx = crop.getContext("2d");
  if (!cropCtx) return null;
  cropCtx.drawImage(base, sx, sy, sw, sh, 0, 0, ow, oh);

  return {
    dataUrl: crop.toDataURL("image/jpeg", FRAME.jpegQuality),
    imageData,
    t: Math.round(video.currentTime * 1000),
    width: sw,
    height: sh,
  };
}

/**
 * 분석 주기(기본 5fps)마다 grabFrame을 호출하는 타이머.
 * requestAnimationFrame 대신 고정 주기를 쓴다 — 60fps 화면 갱신과 분석 주기를 분리하기 위함.
 */
export function startFrameSampler(options: {
  video: HTMLVideoElement | null;
  getRoi: () => RoiRect;
  fps: number;
  onFrame: (frame: SampledFrame) => void;
  onIdle?: () => void;
}): FrameSampler {
  const { video, getRoi, fps, onFrame, onIdle } = options;
  const intervalMs = Math.max(1000 / 10, 1000 / Math.max(1, fps));
  const timer = window.setInterval(() => {
    const frame = grabFrame(video, getRoi());
    if (frame) onFrame(frame);
    else onIdle?.();
  }, intervalMs);

  return {
    stop: () => window.clearInterval(timer),
  };
}
