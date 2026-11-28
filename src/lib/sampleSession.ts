// 샘플 모드의 모의 판정 타임라인.
// 04_scorched처럼 '단계가 바뀌는 과정'을 보여 주는 클립은 재생과 함께
// 1초마다 모의 캡션·위험도를 로그에 쌓는다. 영상은 실제, 판정은 모의다.

import type { SampleClip, SampleSegment } from "./config";
import { buildFrameForState, type MockFrame } from "./mockSession";

/** 클립 길이(초). 타임라인이 없으면 0. */
export function sampleDuration(clip: SampleClip): number {
  if (clip.durationSec) return clip.durationSec;
  const last = clip.timeline?.[clip.timeline.length - 1];
  return last ? last.to : 0;
}

/** 재생 위치(초)에 해당하는 구간. 끝을 넘어가면 마지막 구간을 돌려준다. */
export function sampleSegmentAt(clip: SampleClip, t: number): SampleSegment | undefined {
  const timeline = clip.timeline;
  if (!timeline || timeline.length === 0) return undefined;
  const found = timeline.find((segment) => t >= segment.from && t < segment.to);
  return found ?? timeline[timeline.length - 1];
}

/** 샘플 재생 위치에 대한 모의 캡션·판정 한 묶음. 타임라인이 없으면 null. */
export function buildSampleFrame(clip: SampleClip, t: number): MockFrame | null {
  const segment = sampleSegmentAt(clip, t);
  if (!segment) return null;
  return buildFrameForState(t, segment.state, {
    riskCenter: segment.risk,
    captionKo: segment.captionKo,
    captionEn: segment.captionEn,
    evidence: segment.evidence,
    idPrefix: `sample-${clip.id}`,
    source: "mock",
  });
}
