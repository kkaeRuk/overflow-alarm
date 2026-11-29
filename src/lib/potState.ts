// '미탐지'(냄비 화면 아님)를 다루는 작은 순수 모듈.
//
// 2026-11-30 사용자 요청: "냄비 화면이 아닌 것도 구분해 주라. 미탐지로".
// 조리 5단계(S0~S4)와는 별개로, ROI 안에 냄비·프라이팬·주전자·뚝배기 같은 조리 용기가
// 보이지 않으면 5단계 판정을 하지 않고 화면에 `미탐지`로 표시한다. 위험도는 0이고
// S3·S4 경고 띠와 원격 알림은 울리지 않는다.
//
// 판단은 VLM의 `pot_present`가 맡는다(픽셀 휴리스틱은 사물의 의미를 구분하지 못하므로,
// 휴리스틱은 화면이 거의 검은 경우만 미탐지로 본다).

import { NO_POT_TEXT } from "./config";
import type { DisplayState, PotPresent, StateCode } from "./types";

/** 값이 없는 예전 로그·모의 데이터는 '탐지됨'으로 읽는다(하위 호환). */
export function isNoPot(value: { potPresent?: PotPresent } | null | undefined): boolean {
  return value?.potPresent === false;
}

/** 화면 표시 상태 코드: 조리 5단계 또는 `NONE`(미탐지). */
export function displayCodeOf(value: {
  state: StateCode;
  potPresent?: PotPresent;
}): DisplayState {
  return isNoPot(value) ? "NONE" : value.state;
}

/** 미탐지일 때의 5단계 확률. 판정 자체를 하지 않았으므로 모두 0이다. */
export function noPotProbs(): Record<StateCode, number> {
  return { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 };
}

/**
 * 미탐지일 때의 캡션. VLM이 실제로 본 장면을 적었다면 그 문장을 그대로 쓰고
 * ("책상과 키보드가 보이며 냄비가 없습니다."), 비어 있을 때만 기본 안내 문장을 쓴다.
 */
export function noPotCaption(source?: { captionKo?: string; captionEn?: string }): {
  ko: string;
  en: string;
} {
  const ko = source?.captionKo?.trim() ?? "";
  const en = source?.captionEn?.trim() ?? "";
  if (ko) return { ko, en: en || NO_POT_TEXT.captionEn };
  return { ko: NO_POT_TEXT.captionKo, en: en || NO_POT_TEXT.captionEn };
}
