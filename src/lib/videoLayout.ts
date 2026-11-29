/**
 * 영상 칸(스테이지)의 모양과, 그 안에서 영상이 실제로 그려지는 사각형을 계산한다.
 *
 * 이 앱은 `object-contain`으로 영상을 넣고, 화면 회전 버튼이 영상 칸과 영상을 함께 돌린다.
 * 회전이 90°·270°이면 영상의 가로·세로가 화면에서 뒤바뀌므로
 * - 칸의 비율도 원본 비디오의 실제 `videoWidth × videoHeight`를 돌린 값이어야 하고,
 * - 영상 사각형은 "돌린 뒤의 외곽"이 칸 안에 들어오도록 맞춘 다음 제자리에서 돌려야 한다.
 * 이 계산을 컴포넌트 밖으로 빼서 단위 테스트로 고정한다.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 원본 크기를 아직 읽지 못했을 때(메타데이터 전) 쓰는 값. 웹캠 요청값과 같은 16:9. */
export const FALLBACK_VIDEO_SIZE: Size = { width: 1280, height: 720 };

/** 세로·가로가 뒤바뀌는 회전인지(90°·270°). */
export function isQuarterTurn(rotation: number): boolean {
  const normalized = ((rotation % 360) + 360) % 360;
  return normalized === 90 || normalized === 270;
}

/**
 * 화면에 보이는 영상의 가로÷세로 비율. 회전이 90°·270°이면 원본 비율의 역수다.
 * 원본 크기를 아직 모르면 16:9(회전 시 9:16)로 본다.
 */
export function displayAspect(video: Size, rotation: number): number {
  const width = video.width > 0 ? video.width : FALLBACK_VIDEO_SIZE.width;
  const height = video.height > 0 ? video.height : FALLBACK_VIDEO_SIZE.height;
  return isQuarterTurn(rotation) ? height / width : width / height;
}

/**
 * 칸 안에서 영상이 차지하는 사각형(회전 전 좌표).
 *
 * 90°·270°에서는 사각형을 칸 중앙에서 돌리므로, 돌린 뒤의 외곽(높이×폭)이 칸에 꼭 맞도록
 * 배율을 정한다. 그래서 회전 시 돌아간 사각형은 칸을 가득 채우고 잘리지 않는다.
 */
export function fitVideoBox(container: Size, video: Size, rotation: number): VideoBox {
  const vw = video.width > 0 ? video.width : FALLBACK_VIDEO_SIZE.width;
  const vh = video.height > 0 ? video.height : FALLBACK_VIDEO_SIZE.height;
  const cw = Math.max(0, container.width);
  const ch = Math.max(0, container.height);
  const scale = isQuarterTurn(rotation)
    ? Math.min(cw / vh, ch / vw)
    : Math.min(cw / vw, ch / vh);
  const width = vw * scale;
  const height = vh * scale;
  return {
    left: (cw - width) / 2,
    top: (ch - height) / 2,
    width,
    height,
  };
}

/**
 * 화면에서 영상 사각형의 중심으로부터 잰 오프셋(px)을 영상 기준 0~1 좌표로 되돌린다.
 *
 * 회전한 요소의 `getBoundingClientRect()`는 돌아간 사각형의 외곽을 돌려주므로,
 * 중심에서의 거리를 회전만큼 역회전시켜 요소 자신의 좌표계로 옮긴 뒤 크기로 나눈다.
 * ROI 오버레이가 영상과 같은 각도로 돌아 있어도 포인터가 가리킨 영상 위 위치를 그대로 얻는다.
 */
export function normalizedFromScreenOffset(offset: Point, box: Size, rotation: number): Point {
  if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const localX = offset.x * cos + offset.y * sin;
  const localY = -offset.x * sin + offset.y * cos;
  return {
    x: localX / box.width + 0.5,
    y: localY / box.height + 0.5,
  };
}
