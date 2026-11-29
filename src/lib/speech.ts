// 상태 변경 한국어 음성 안내(Web Speech API).
//
// - `window.speechSynthesis`가 없는 환경(SSR·jsdom·구형 브라우저)에서는 조용한 no-op이 된다.
//   화면은 음성 때문에 오류를 내지 않는다.
// - 새 문장을 말하기 전에 항상 `cancel()`로 이전 발화·예약을 끊는다(문장이 겹치지 않게).
// - iOS Safari는 사용자 클릭 안에서 한 번 발화해야 이후 발화가 열린다. 그래서 토글을 켜는
//   클릭 안에서 `음성 안내를 켭니다`를 말하고, 수신 화면처럼 나중에 발화하는 곳은
//   `알림 수신 시작` 클릭 안에서 `unlock()`(들리지 않는 짧은 발화)으로 미리 열어 둔다.
// - 경고음(`alertSound.ts`의 Web Audio)과는 호출하는 쪽에서 `delayMs`로 순서를 비켜 준다.

import { SPEECH } from "./config";
import type { StateCode } from "./types";

/** 음성 안내를 읽는 단계(S0는 무음). */
export type SpeechState = Exclude<StateCode, "S0">;
/** 화면 표시 상태 전체(미탐지 포함). */
export type SpeechDisplayState = StateCode | "NONE";

export interface SpeechAnnouncer {
  /** 이 환경이 브라우저 음성 합성을 지원하는지. false면 모든 호출이 no-op이다. */
  readonly supported: boolean;
  /** iOS Safari: 사용자 제스처(클릭) 안에서 오디오 잠금을 푼다. 들리지 않는 발화를 한 번 넣는다. */
  unlock: () => void;
  /** 새 문장을 말한다. 이전 발화와 예약된 문장은 취소된다. */
  announce: (text: string, options?: { delayMs?: number }) => void;
  /** 말하던 문장과 예약을 모두 취소한다. */
  cancel: () => void;
  /** 화면을 떠날 때 예약 타이머만 정리한다(발화 중인 문장은 그대로 둔다). */
  dispose: () => void;
}

type SynthLike = Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices">;

/** 음성 합성을 쓸 수 있는 브라우저인지. SSR·jsdom에서는 false. */
export function isSpeechSupported(): boolean {
  if (typeof window === "undefined") return false;
  const synth = (window as Window & { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth || typeof synth.speak !== "function" || typeof synth.cancel !== "function") {
    return false;
  }
  return typeof SpeechSynthesisUtterance === "function";
}

function currentSynth(): SpeechSynthesis | null {
  if (!isSpeechSupported()) return null;
  return (window as Window & { speechSynthesis: SpeechSynthesis }).speechSynthesis;
}

/** 한국어 음성을 고른다(없으면 브라우저 기본 음성 + lang=ko-KR로 맡긴다). */
function pickKoreanVoice(synth: SynthLike): SpeechSynthesisVoice | null {
  try {
    const voices = synth.getVoices?.() ?? [];
    const korean = voices.filter((voice) => (voice.lang ?? "").toLowerCase().startsWith("ko"));
    return korean.find((voice) => voice.lang.toLowerCase() === "ko-kr") ?? korean[0] ?? null;
  } catch {
    return null;
  }
}

const NOOP: SpeechAnnouncer = {
  supported: false,
  unlock: () => undefined,
  announce: () => undefined,
  cancel: () => undefined,
  dispose: () => undefined,
};

/**
 * 테스트에서 가짜 synth를 넣을 수 있게 분리한 생성기.
 * `createUtterance`는 보통 `(text) => new SpeechSynthesisUtterance(text)`.
 */
export function makeSpeechAnnouncer(
  synth: SynthLike,
  createUtterance: (text: string) => SpeechSynthesisUtterance,
): SpeechAnnouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const cancelSpeech = () => {
    try {
      synth.cancel();
    } catch {
      // 브라우저가 거부해도 화면 흐름은 막지 않는다.
    }
  };

  const speakNow = (text: string) => {
    clearTimer();
    try {
      const utterance = createUtterance(text);
      utterance.lang = SPEECH.lang;
      utterance.rate = SPEECH.rate;
      utterance.pitch = SPEECH.pitch;
      utterance.volume = SPEECH.volume;
      const voice = pickKoreanVoice(synth);
      if (voice) utterance.voice = voice;
      synth.speak(utterance);
    } catch {
      // 발화 실패는 조용히 넘긴다(음성은 보조 수단이다).
    }
  };

  return {
    supported: true,

    unlock() {
      clearTimer();
      cancelSpeech();
      try {
        const utterance = createUtterance(" ");
        utterance.lang = SPEECH.lang;
        utterance.volume = 0; // 들리지 않게: 잠금만 푼다.
        synth.speak(utterance);
      } catch {
        // 다음 클릭에서 다시 시도한다.
      }
    },

    announce(text, options) {
      clearTimer();
      // 겹침 방지: 남아 있는 발화와 예약을 먼저 끊고 새 문장을 말한다.
      cancelSpeech();
      const delay = Math.max(0, options?.delayMs ?? 0);
      if (delay === 0) {
        speakNow(text);
        return;
      }
      timer = setTimeout(() => speakNow(text), delay);
    },

    cancel() {
      clearTimer();
      cancelSpeech();
    },

    dispose() {
      clearTimer();
    },
  };
}

/** 브라우저 기본 음성 안내기. 지원하지 않는 환경에서는 no-op. */
export function createSpeechAnnouncer(): SpeechAnnouncer {
  const synth = currentSynth();
  if (!synth) return NOOP;
  return makeSpeechAnnouncer(synth, (text) => new SpeechSynthesisUtterance(text));
}

// 화면 여러 곳(상단 토글·설정 패널·분석 훅·수신 탭)이 같은 발화기를 나눠 쓴다.
// 그래야 한 곳에서 시작한 문장을 다른 곳이 끊을 수 있다(동시에 두 문장이 겹치지 않게).
let shared: SpeechAnnouncer | null = null;
/** 앱 전체가 함께 쓰는 발화기(첫 호출 시 생성, 지원하지 않으면 no-op). */
export function sharedSpeechAnnouncer(): SpeechAnnouncer {
  shared ??= createSpeechAnnouncer();
  return shared;
}

/** 테스트에서 공유 발화기를 갈아 끼우기 위한 훅. 인자 없이 부르면 초기화한다. */
export function setSharedSpeechAnnouncer(next?: SpeechAnnouncer): SpeechAnnouncer {
  shared = next ?? createSpeechAnnouncer();
  return shared;
}

/** 위험 단계(S3·S4)인지. 위험은 최소 간격 제한을 받지 않고 바로 읽는다. */
export function isUrgentState(state: SpeechDisplayState | null): boolean {
  return state === "S3" || state === "S4";
}

/**
 * 발화 사이 최소 간격을 지켰는지. `lastSpokeAt`이 없으면 처음이므로 말한다.
 * (탐색 중 1초마다 상태가 바뀌어도 같은 단계를 연달아 읽지 않게 하는 장치)
 */
export function shouldAnnounce(
  now: number,
  lastSpokeAt: number | null,
  minIntervalMs: number = SPEECH.minIntervalMs,
): boolean {
  if (lastSpokeAt === null) return true;
  return now - lastSpokeAt >= minIntervalMs;
}

/**
 * 상태가 `previous` → `next`로 바뀔 때 읽을 문장. 없으면 null(무음).
 *
 * - S2·S3·S4: 그 단계 문구를 읽는다.
 * - S1(예열): 안전(S0)·처음에서 올라올 때만 읽는다. 끓던 물이 식어 내려오는 S2→S1은
 *   굳이 알리지 않는다(수다 방지).
 * - S0: 위험(S3·S4)에서 내려왔을 때만 "정상 상태로 돌아왔습니다." 한 마디.
 * - 미탐지(NONE)·판정 없음(null): 무음.
 */
export function speechLineFor(
  previous: SpeechDisplayState | null,
  next: SpeechDisplayState | null,
): string | null {
  if (next === null || next === "NONE") return null;
  if (next === previous) return null; // 같은 단계가 반복되면 다시 읽지 않는다.
  if (next === "S0") {
    return previous === "S3" || previous === "S4" ? SPEECH.recoveredLine : null;
  }
  if (next === "S1") {
    return previous === "S0" || previous === null ? SPEECH.lines.S1 : null;
  }
  return SPEECH.lines[next];
}

/** 저장된 음성 안내 켜짐/꺼짐(기본값은 켜짐). */
export function loadSpeechEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SPEECH.storageKey);
    if (raw === "off") return false;
  } catch {
    // 저장소가 막혀 있으면 기본값을 쓴다.
  }
  return true;
}

export function saveSpeechEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SPEECH.storageKey, enabled ? "on" : "off");
  } catch {
    // 저장하지 못해도 이번 세션 동안은 store 값으로 동작한다.
  }
}
