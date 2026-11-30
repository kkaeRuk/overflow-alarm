// 상태 변경 한국어 음성 안내.
//
// - 기본은 `public/audio/*.mp3`에 미리 만들어 둔 자연스러운 여성 아나운서 톤 음성을 `Audio`로
//   재생한다(브라우저 내장 TTS의 기계적인 소리 대신). 파일은 `scripts/generate-speech.sh`로 만든다.
// - mp3가 없는 문구이거나 `play()`가 거부되면 `window.speechSynthesis`로 대신 읽는다(보조 수단).
// - `Audio`도 `speechSynthesis`도 없는 환경(SSR·jsdom·구형 브라우저)에서는 조용한 no-op이 된다.
//   화면은 음성 때문에 오류를 내지 않는다.
// - 새 문장을 말하기 전에 항상 이전 재생·발화를 끊는다(문장이 겹치지 않게).
// - iOS Safari는 사용자 클릭 안에서 한 번 재생해야 이후 재생이 열린다. 그래서 토글을 켜는
//   클릭 안에서 `음성 안내를 켭니다`를 재생하고, 수신 화면처럼 나중에 재생하는 곳은
//   `알림 수신 시작` 클릭 안에서 `unlock()`(볼륨 0으로 짧게 재생)으로 미리 열어 둔다.
//   같은 `Audio` 요소를 계속 쓰므로 한 번 열린 요소는 이후 문장도 재생된다.
// - 경고음(`alertSound.ts`의 Web Audio)과는 호출하는 쪽에서 `delayMs`로 순서를 비켜 준다.

import { SPEECH, publicAssetPath } from "./config";
import type { StateCode } from "./types";

/** 음성 안내를 읽는 단계(S0는 무음). */
export type SpeechState = Exclude<StateCode, "S0">;
/** 화면 표시 상태 전체(미탐지 포함). */
export type SpeechDisplayState = StateCode | "NONE";

export interface SpeechAnnouncer {
  /** 이 환경이 음성 안내(미리 만든 mp3 또는 브라우저 음성 합성)를 지원하는지. false면 모든 호출이 no-op이다. */
  readonly supported: boolean;
  /** iOS Safari: 사용자 제스처(클릭) 안에서 오디오 잠금을 푼다. 들리지 않게 한 번 재생한다. */
  unlock: () => void;
  /** 새 문장을 말한다. 이전 발화와 예약된 문장은 취소된다. */
  announce: (text: string, options?: { delayMs?: number }) => void;
  /** 말하던 문장과 예약을 모두 취소한다. */
  cancel: () => void;
  /** 화면을 떠날 때 예약 타이머만 정리한다(재생 중인 문장은 그대로 둔다). */
  dispose: () => void;
}

type SynthLike = Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices">;

/** `Audio` 요소 중 이 모듈이 쓰는 부분(테스트에서 가짜를 넣을 수 있게 최소한만). */
export interface AudioHandle {
  src: string;
  volume: number;
  /** iOS Safari는 `volume` 설정을 무시하므로, 들리지 않게 할 때는 `muted`를 함께 쓴다. */
  muted?: boolean;
  currentTime: number;
  play: () => Promise<void> | void;
  pause: () => void;
  /** mp3 재생 지원 여부 확인용(jsdom처럼 못 하는 환경을 걸러 낸다). */
  canPlayType?: (type: string) => string;
}

/** 문장 → 미리 만든 음성 파일. `SPEECH`의 문구를 그대로 키로 쓴다. */
const AUDIO_FILES: Array<[string, string]> = [
  [SPEECH.lines.S1, SPEECH.audio.lines.S1],
  [SPEECH.lines.S2, SPEECH.audio.lines.S2],
  [SPEECH.lines.S3, SPEECH.audio.lines.S3],
  [SPEECH.lines.S4, SPEECH.audio.lines.S4],
  [SPEECH.recoveredLine, SPEECH.audio.recovered],
  [SPEECH.enabledLine, SPEECH.audio.enabled],
  [SPEECH.testLine, SPEECH.audio.test],
];

/**
 * 문장에 맞는 mp3의 public 경로. 없으면 null(브라우저 음성 합성으로 넘어간다).
 * 배포 서브패스(`NEXT_PUBLIC_BASE_PATH`)는 `publicAssetPath`가 붙인다.
 */
export function speechAudioPath(text: string): string | null {
  const match = AUDIO_FILES.find(([line]) => line === text);
  return match ? publicAssetPath(match[1]) : null;
}

/** 브라우저에서 `Audio` 요소를 만들 수 있으면 만든다(SSR·jsdom·구형 브라우저는 null). */
function createBrowserAudio(): AudioHandle | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as Window & { Audio?: typeof Audio }).Audio;
  if (typeof Ctor !== "function") return null;
  try {
    return new Ctor() as unknown as AudioHandle;
  } catch {
    return null;
  }
}

/** mp3를 실제로 재생할 수 있는 브라우저인지(jsdom은 `canPlayType`이 빈 문자열). */
export function isAudioSupported(): boolean {
  const audio = createBrowserAudio();
  if (!audio) return false;
  try {
    return typeof audio.canPlayType === "function" && audio.canPlayType("audio/mpeg") !== "";
  } catch {
    return false;
  }
}

/** 브라우저 음성 합성을 쓸 수 있는 브라우저인지. SSR·jsdom에서는 false. */
export function isSpeechSupported(): boolean {
  if (typeof window === "undefined") return false;
  const synth = (window as Window & { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth || typeof synth.speak !== "function" || typeof synth.cancel !== "function") {
    return false;
  }
  return typeof SpeechSynthesisUtterance === "function";
}

/** 음성 안내를 낼 수 있는 수단이 하나라도 있는지(미리 만든 mp3 또는 음성 합성). */
export function isVoiceSupported(): boolean {
  return isAudioSupported() || isSpeechSupported();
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
 * 테스트에서 가짜 synth·Audio를 넣을 수 있게 분리한 생성기.
 * - `createUtterance`는 보통 `(text) => new SpeechSynthesisUtterance(text)`.
 * - `createAudio`를 주면 미리 만든 mp3 재생을 먼저 시도하고, 없거나 실패하면 synth로 넘어간다.
 */
export function makeSpeechAnnouncer(
  synth: SynthLike | null,
  createUtterance: ((text: string) => SpeechSynthesisUtterance) | null,
  createAudio?: (() => AudioHandle | null) | null,
): SpeechAnnouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  // iOS에서 한 번 사용자 클릭으로 열린 요소를 계속 쓴다(문장마다 새 요소를 만들면 다시 잠긴다).
  let audio: AudioHandle | null = null;
  let audioTried = false;
  let loadedSrc: string | null = null;

  const getAudio = (): AudioHandle | null => {
    if (!createAudio) return null;
    if (!audioTried) {
      audioTried = true;
      try {
        audio = createAudio();
      } catch {
        audio = null;
      }
    }
    return audio;
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const cancelSpeech = () => {
    if (!synth) return;
    try {
      synth.cancel();
    } catch {
      // 브라우저가 거부해도 화면 흐름은 막지 않는다.
    }
  };

  const stopAudio = () => {
    if (!audio) return;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch {
      // 재생 중이 아니거나 요소가 없어도 넘긴다.
    }
  };

  const speakWithSynth = (text: string) => {
    if (!synth || !createUtterance) return;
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

  const speakNow = (text: string) => {
    clearTimer();
    const path = speechAudioPath(text);
    const element = path ? getAudio() : null;
    if (!path || !element) {
      speakWithSynth(text);
      return;
    }
    try {
      if (loadedSrc !== path) {
        element.src = path;
        loadedSrc = path;
      }
      element.volume = SPEECH.volume;
      element.muted = false;
      element.currentTime = 0;
      const played = element.play();
      // 재생이 거부되면(파일 없음·자동재생 차단·코덱 없음) 브라우저 음성으로 대신 읽는다.
      if (played && typeof played.catch === "function") {
        played.catch(() => speakWithSynth(text));
      }
    } catch {
      speakWithSynth(text);
    }
  };

  return {
    supported: Boolean(synth) || Boolean(createAudio),

    unlock() {
      clearTimer();
      cancelSpeech();
      const element = getAudio();
      if (element) {
        // 볼륨 0으로 짧게 재생해 iOS 오디오 잠금만 푼다. 같은 요소를 이후에도 쓴다.
        try {
          const path = publicAssetPath(SPEECH.audio.enabled);
          if (loadedSrc !== path) {
            element.src = path;
            loadedSrc = path;
          }
          element.volume = 0;
          element.muted = true; // iOS Safari는 volume 0을 무시한다.
          const played = element.play();
          const settle = () => {
            try {
              element.pause();
              element.currentTime = 0;
              element.muted = false;
            } catch {
              // 무시.
            }
          };
          if (played && typeof played.then === "function") played.then(settle, () => undefined);
          else settle();
        } catch {
          // 다음 클릭에서 다시 시도한다.
        }
        return;
      }
      if (!synth || !createUtterance) return;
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
      // 겹침 방지: 남아 있는 재생·발화와 예약을 먼저 끊고 새 문장을 말한다.
      stopAudio();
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
      stopAudio();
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
  const audio = isAudioSupported() ? createBrowserAudio : null;
  if (!synth && !audio) return NOOP;
  return makeSpeechAnnouncer(
    synth,
    synth ? (text) => new SpeechSynthesisUtterance(text) : null,
    audio,
  );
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
