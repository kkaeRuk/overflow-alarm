// 수신 화면의 짧은 경고음.
//
// iOS Safari는 사용자 클릭 없이 만든 AudioContext에서는 소리를 내지 못한다. 그래서
// `알림 수신 시작` 버튼 클릭 안에서 컨텍스트를 만들고 resume()해 열어 둔 뒤(unlock),
// 이후 메시지가 올 때마다 짧은 음을 낸다. 오디오를 못 쓰는 환경(jsdom 등)에서는
// createAlertSound()가 null을 돌려주고 화면은 조용히 넘어간다.

import type { StateCode } from "./types";

export interface AlertSound {
  /** 사용자 클릭 안에서 호출해 오디오 컨텍스트를 연다. */
  unlock: () => Promise<void>;
  /** S2는 한 음, S3·S4는 두 음(더 급하게 들리도록). */
  beep: (state: StateCode | null) => void;
  close: () => void;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return candidate.AudioContext ?? candidate.webkitAudioContext ?? null;
}

export function createAlertSound(volume = 0.06): AlertSound | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;

  let context: AudioContext | null = null;
  const ensure = (): AudioContext | null => {
    if (context) return context;
    try {
      context = new Ctor();
    } catch {
      context = null;
    }
    return context;
  };

  return {
    async unlock() {
      const ctx = ensure();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          // 다음 클릭에서 다시 시도한다.
        }
      }
    },

    beep(state) {
      const ctx = ensure();
      if (!ctx) return;
      if (ctx.state === "suspended") void ctx.resume();
      const tones = state === "S3" || state === "S4" ? [880, 620] : [740];
      const start = ctx.currentTime;
      tones.forEach((frequency, index) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        const at = start + index * 0.19;
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
        oscillator.connect(gain).connect(ctx.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.18);
      });
    },

    close() {
      const ctx = context;
      context = null;
      if (ctx) void ctx.close().catch(() => undefined);
    },
  };
}
