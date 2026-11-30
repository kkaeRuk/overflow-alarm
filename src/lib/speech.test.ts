import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SPEECH } from "@/lib/config";
import {
  createSpeechAnnouncer,
  isAudioSupported,
  isSpeechSupported,
  isUrgentState,
  isVoiceSupported,
  loadSpeechEnabled,
  makeSpeechAnnouncer,
  saveSpeechEnabled,
  setSharedSpeechAnnouncer,
  sharedSpeechAnnouncer,
  shouldAnnounce,
  speechAudioPath,
  speechLineFor,
  type AudioHandle,
} from "@/lib/speech";

/** 발화 순서를 기록하는 가짜 speechSynthesis. */
function makeFakeSynth() {
  const events: string[] = [];
  const utterances: SpeechSynthesisUtterance[] = [];
  const synth = {
    speak: (utterance: SpeechSynthesisUtterance) => {
      events.push("speak");
      utterances.push(utterance);
    },
    cancel: () => {
      events.push("cancel");
    },
    getVoices: () => [],
  } as unknown as Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices">;
  return { synth, events, utterances };
}

/** jsdom에 SpeechSynthesisUtterance가 없어도 되는 가짜 발화 객체. */
function makeUtterance(text: string) {
  return { text, lang: "", rate: 1, pitch: 1, volume: 1, voice: null } as unknown as
    SpeechSynthesisUtterance;
}

/** 재생·정지 호출을 기록하는 가짜 Audio 요소. */
function makeFakeAudio(playImpl: () => Promise<void> | void = () => Promise.resolve()) {
  const calls: string[] = [];
  const audio: AudioHandle = {
    src: "",
    volume: 1,
    muted: false,
    currentTime: 0,
    play: () => {
      calls.push("play");
      return playImpl();
    },
    pause: () => {
      calls.push("pause");
    },
    canPlayType: () => "probably",
  };
  return { audio, calls };
}

describe("음성 안내 문구 선택", () => {
  it("S1~S4는 단계 문구를 읽는다", () => {
    expect(speechLineFor("S0", "S1")).toBe(SPEECH.lines.S1);
    expect(speechLineFor("S1", "S2")).toBe(SPEECH.lines.S2);
    expect(speechLineFor("S2", "S3")).toBe(SPEECH.lines.S3);
    expect(speechLineFor("S3", "S4")).toBe(SPEECH.lines.S4);
  });

  it("S0는 무음이고, 위험(S3·S4)에서 내려왔을 때만 복귀를 한 마디 한다", () => {
    expect(speechLineFor("S1", "S0")).toBeNull();
    expect(speechLineFor("S2", "S0")).toBeNull();
    expect(speechLineFor(null, "S0")).toBeNull();
    expect(speechLineFor("S3", "S0")).toBe(SPEECH.recoveredLine);
    expect(speechLineFor("S4", "S0")).toBe(SPEECH.recoveredLine);
  });

  it("예열(S1)은 안전·처음에서 올라올 때만 읽는다(끓던 물이 식는 하강은 무음)", () => {
    expect(speechLineFor("S0", "S1")).not.toBeNull();
    expect(speechLineFor(null, "S1")).not.toBeNull();
    expect(speechLineFor("S2", "S1")).toBeNull();
    expect(speechLineFor("S3", "S1")).toBeNull();
  });

  it("같은 단계가 반복되면 읽지 않는다", () => {
    expect(speechLineFor("S2", "S2")).toBeNull();
    expect(speechLineFor("S3", "S3")).toBeNull();
    expect(speechLineFor("NONE", "NONE")).toBeNull();
    expect(speechLineFor(null, null)).toBeNull();
  });

  it("미탐지(NONE)와 판정 없음(null)은 무음이다", () => {
    expect(speechLineFor("S2", "NONE")).toBeNull();
    expect(speechLineFor("S3", "NONE")).toBeNull();
    expect(speechLineFor("S2", null)).toBeNull();
  });
});

describe("발화 간격 규칙", () => {
  it("처음은 말하고, 최소 간격 안이면 말하지 않는다", () => {
    expect(shouldAnnounce(1_000, null)).toBe(true);
    expect(shouldAnnounce(1_000 + SPEECH.minIntervalMs - 1, 1_000)).toBe(false);
    expect(shouldAnnounce(1_000 + SPEECH.minIntervalMs, 1_000)).toBe(true);
  });

  it("S3·S4만 긴급 단계로 본다", () => {
    expect(isUrgentState("S3")).toBe(true);
    expect(isUrgentState("S4")).toBe(true);
    expect(isUrgentState("S2")).toBe(false);
    expect(isUrgentState("NONE")).toBe(false);
    expect(isUrgentState(null)).toBe(false);
  });
});

describe("발화기", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("한국어(ko-KR) 문장을 말하고, 말하기 전에 이전 발화를 끊는다", () => {
    const { synth, events, utterances } = makeFakeSynth();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance);

    announcer.announce(SPEECH.lines.S3);

    expect(events).toEqual(["cancel", "speak"]);
    expect(utterances).toHaveLength(1);
    expect(utterances[0].text).toBe(SPEECH.lines.S3);
    expect(utterances[0].lang).toBe("ko-KR");
    expect(announcer.supported).toBe(true);
  });

  it("지연 발화는 그 시간이 지나야 말한다", () => {
    const { synth, utterances } = makeFakeSynth();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance);

    announcer.announce(SPEECH.lines.S2, { delayMs: 500 });
    expect(utterances).toHaveLength(0);

    vi.advanceTimersByTime(499);
    expect(utterances).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(utterances).toHaveLength(1);
    expect(utterances[0].text).toBe(SPEECH.lines.S2);
  });

  it("새 발화가 오면 예약해 둔 이전 문장은 버린다(겹침 방지)", () => {
    const { synth, utterances } = makeFakeSynth();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance);

    announcer.announce(SPEECH.lines.S2, { delayMs: 500 });
    announcer.announce(SPEECH.lines.S4);

    expect(utterances.map((u) => u.text)).toEqual([SPEECH.lines.S4]);

    vi.advanceTimersByTime(1_000);
    expect(utterances.map((u) => u.text)).toEqual([SPEECH.lines.S4]);
  });

  it("cancel()은 예약된 문장과 진행 중인 발화를 끊는다", () => {
    const { synth, events, utterances } = makeFakeSynth();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance);

    announcer.announce(SPEECH.lines.S3, { delayMs: 500 });
    announcer.cancel();
    vi.advanceTimersByTime(1_000);

    expect(utterances).toHaveLength(0);
    expect(events).toContain("cancel");
  });

  it("unlock()은 들리지 않는 짧은 발화로 iOS 오디오 잠금만 푼다", () => {
    const { synth, utterances } = makeFakeSynth();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance);

    announcer.unlock();

    expect(utterances).toHaveLength(1);
    expect(utterances[0].volume).toBe(0);
    expect(utterances[0].text.trim()).toBe("");
  });

  it("speechSynthesis가 없는 환경(jsdom)에서는 조용히 no-op이다", () => {
    expect(isSpeechSupported()).toBe(false);
    const announcer = createSpeechAnnouncer();
    expect(announcer.supported).toBe(false);
    expect(() => {
      announcer.unlock();
      announcer.announce("테스트");
      announcer.cancel();
      announcer.dispose();
    }).not.toThrow();
  });
});

describe("미리 만든 안내 음성(mp3)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("문구마다 맞는 mp3 경로를 돌려주고, 모르는 문구는 null이다", () => {
    expect(speechAudioPath(SPEECH.lines.S1)).toBe(SPEECH.audio.lines.S1);
    expect(speechAudioPath(SPEECH.lines.S3)).toBe(SPEECH.audio.lines.S3);
    expect(speechAudioPath(SPEECH.recoveredLine)).toBe(SPEECH.audio.recovered);
    expect(speechAudioPath(SPEECH.enabledLine)).toBe(SPEECH.audio.enabled);
    expect(speechAudioPath(SPEECH.testLine)).toBe(SPEECH.audio.test);
    expect(speechAudioPath("여기 없는 문구")).toBeNull();
  });

  it("mp3가 있으면 브라우저 음성 대신 그 파일을 재생한다", () => {
    const { synth, utterances } = makeFakeSynth();
    const { audio, calls } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance, () => audio);

    announcer.announce(SPEECH.lines.S3);

    expect(calls).toEqual(["play"]);
    expect(audio.src).toBe(SPEECH.audio.lines.S3);
    expect(audio.volume).toBe(SPEECH.volume);
    expect(utterances).toHaveLength(0);
    expect(announcer.supported).toBe(true);
  });

  it("새 문장을 재생하기 전에 재생 중이던 음성을 멈춘다(겹침 방지)", () => {
    const { audio, calls } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(null, null, () => audio);

    announcer.announce(SPEECH.lines.S2);
    audio.currentTime = 3;
    announcer.announce(SPEECH.lines.S4);

    expect(calls).toEqual(["play", "pause", "play"]);
    expect(audio.src).toBe(SPEECH.audio.lines.S4);
  });

  it("같은 파일을 다시 읽을 때는 처음부터 재생한다", () => {
    const { audio } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(null, null, () => audio);

    announcer.announce(SPEECH.lines.S2);
    audio.currentTime = 1.5;
    announcer.announce(SPEECH.lines.S2);

    expect(audio.currentTime).toBe(0);
  });

  it("mp3가 없는 문구는 브라우저 음성으로 대신 읽는다", () => {
    const { synth, utterances } = makeFakeSynth();
    const { audio } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(synth, makeUtterance, () => audio);

    announcer.announce("여기 없는 문구");

    expect(utterances.map((u) => u.text)).toEqual(["여기 없는 문구"]);
  });

  it("재생이 거부되면(파일 없음·자동재생 차단) 브라우저 음성으로 넘어간다", async () => {
    const { synth, utterances } = makeFakeSynth();
    const { audio } = makeFakeAudio(() => Promise.reject(new Error("NotAllowedError")));
    const announcer = makeSpeechAnnouncer(synth, makeUtterance, () => audio);

    announcer.announce(SPEECH.lines.S2);
    await Promise.resolve();
    await Promise.resolve();

    expect(utterances.map((u) => u.text)).toEqual([SPEECH.lines.S2]);
  });

  it("play()가 Promise 없이(undefined) 끝나는 환경도 조용히 넘어간다", () => {
    const { synth, utterances } = makeFakeSynth();
    const { audio } = makeFakeAudio(() => undefined);
    const announcer = makeSpeechAnnouncer(synth, makeUtterance, () => audio);

    expect(() => announcer.announce(SPEECH.lines.S1)).not.toThrow();
    expect(utterances).toHaveLength(0);
  });

  it("cancel()은 예약된 문장과 재생을 멈춘다", () => {
    const { audio, calls } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(null, null, () => audio);

    announcer.announce(SPEECH.lines.S3, { delayMs: 500 });
    announcer.cancel();
    vi.advanceTimersByTime(1_000);

    expect(calls).toEqual([]);
    expect(audio.src).toBe("");
  });

  it("unlock()은 볼륨 0으로 짧게 재생해 iOS 잠금만 푼다", async () => {
    const { audio, calls } = makeFakeAudio();
    const announcer = makeSpeechAnnouncer(null, null, () => audio);

    announcer.unlock();

    expect(calls).toEqual(["play"]);
    expect(audio.volume).toBe(0);
    expect(audio.muted).toBe(true); // iOS Safari는 volume 0을 무시하므로 muted도 함께 건다.
    expect(audio.src).toBe(SPEECH.audio.enabled);

    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(["play", "pause"]);
    expect(audio.muted).toBe(false);

    // 다음 안내는 소리가 나야 한다.
    announcer.announce(SPEECH.lines.S2);
    expect(audio.volume).toBe(SPEECH.volume);
    expect(audio.muted).toBe(false);
  });

  it("음성 합성도 Audio도 없는 환경(jsdom)에서는 조용히 no-op이다", () => {
    expect(isAudioSupported()).toBe(false);
    expect(isSpeechSupported()).toBe(false);
    expect(isVoiceSupported()).toBe(false);

    const announcer = createSpeechAnnouncer();
    expect(announcer.supported).toBe(false);
    expect(() => {
      announcer.unlock();
      announcer.announce(SPEECH.lines.S3);
      announcer.cancel();
      announcer.dispose();
    }).not.toThrow();
  });
});

describe("공용 발화기와 켜짐/꺼짐 저장", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setSharedSpeechAnnouncer();
  });

  it("공용 발화기는 같은 인스턴스를 돌려준다", () => {
    expect(sharedSpeechAnnouncer()).toBe(sharedSpeechAnnouncer());
  });

  it("기본값은 켜짐이고, 끈 상태는 storage에 남는다", () => {
    expect(loadSpeechEnabled()).toBe(true);
    saveSpeechEnabled(false);
    expect(window.localStorage.getItem(SPEECH.storageKey)).toBe("off");
    expect(loadSpeechEnabled()).toBe(false);
    saveSpeechEnabled(true);
    expect(loadSpeechEnabled()).toBe(true);
  });
});
