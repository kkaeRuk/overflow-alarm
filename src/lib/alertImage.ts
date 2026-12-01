// 원격 알림에 함께 보내는 캡처 썸네일.
//
// 왜 작은 썸네일인가: 알림은 ntfy.sh의 text/plain 본문 한 건으로 보내는데, 본문이 4KB(4096B)를 넘으면
// ntfy가 글자를 버리고 파일 첨부("You received a file: attachment.txt")로 바꿔 버린다. 그러면 수신 탭이
// 단계·위험도를 읽지 못한다. 그래서 본문(머리줄+캡션)을 뺀 나머지 바이트만큼만 base64 이미지에 쓰고,
// 그 안에 들어갈 때까지 가로·품질을 줄여 가며 다시 인코딩한다.
//
// 이미지는 지금 화면의 ROI 크롭(store의 roiPreview, 장변 512px JPEG)을 canvas로 줄여 만든다.
// 브라우저 밖(테스트·SSR)에서는 canvas가 없으므로 null을 돌려주고, 그러면 알림은 텍스트만 간다.

import { REMOTE } from "./config";

/** 썸네일 생성기. 테스트는 가짜 함수를 넣는다. */
export type ThumbnailMaker = (sourceDataUrl: string, maxChars: number) => Promise<string | null>;

/** UTF-8 기준 바이트 길이(한글 3B). ntfy 한도가 바이트 단위라 글자 수로는 부족하다. */
export function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
  return unescape(encodeURIComponent(text)).length;
}

/**
 * 이미지 줄을 넣을 수 있는 data URL 글자 수(접두어 `data:...;base64,` 포함).
 * `text`는 이미지 줄을 빼고 보낼 본문(머리줄 + 캡션)이다.
 */
export function alertImageBudget(text: string): number {
  const linePrefix = `${REMOTE.image.linePrefix}`;
  return Math.max(0, REMOTE.image.maxBodyBytes - utf8Bytes(text) - utf8Bytes(`\n${linePrefix}`));
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(new Error("이미지를 읽을 수 있는 환경이 아닙니다"));
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("캡처 이미지를 읽지 못했습니다"));
    image.src = source;
  });
}

/**
 * 캡처 이미지를 `maxChars` 글자 이하의 JPEG data URL로 줄인다.
 * 가로 후보(REMOTE.image.widths) × 품질 후보(qualities)를 차례로 시도해 처음 들어가는 조합을 쓴다.
 * 가장 작은 조합도 넘치면 null(이미지 없이 텍스트만 보낸다).
 */
export async function makeAlertThumbnail(
  sourceDataUrl: string,
  maxChars: number,
): Promise<string | null> {
  if (maxChars <= 0 || !sourceDataUrl.startsWith("data:image/")) return null;
  if (typeof document === "undefined") return null;

  let image: HTMLImageElement;
  try {
    image = await loadImage(sourceDataUrl);
  } catch {
    return null;
  }
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (naturalWidth <= 0 || naturalHeight <= 0) return null;

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;

  for (const width of REMOTE.image.widths) {
    const targetWidth = Math.min(width, naturalWidth);
    const targetHeight = Math.max(1, Math.round((naturalHeight / naturalWidth) * targetWidth));
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    for (const quality of REMOTE.image.qualities) {
      for (const format of REMOTE.image.formats) {
        let dataUrl: string;
        try {
          dataUrl = canvas.toDataURL(format, quality);
        } catch {
          return null;
        }
        // 형식을 지원하지 않는 브라우저는 다른 형식(PNG)을 돌려주므로 길이 검사에서 걸러진다.
        if (!dataUrl.startsWith("data:image/")) continue;
        if (dataUrl.length <= maxChars) return dataUrl;
      }
    }
  }
  return null;
}
