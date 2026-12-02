import { describe, expect, it } from "vitest";

import { createLoopClock, observeVideoSeconds, resetLoopClock } from "@/lib/videoClock";

describe("반복 재생 영상 시계", () => {
  it("한 바퀴 안에서는 재생 위치를 그대로 쓴다", () => {
    const clock = createLoopClock();
    expect(observeVideoSeconds(clock, 0, 10)).toBe(0);
    expect(observeVideoSeconds(clock, 3, 10)).toBe(3);
    expect(observeVideoSeconds(clock, 6, 10)).toBe(6);
  });

  it("반복으로 0으로 돌아가도 누적해 단조 증가한다", () => {
    const clock = createLoopClock();
    const seen = [
      observeVideoSeconds(clock, 0.2, 5.5),
      observeVideoSeconds(clock, 3.2, 5.5),
      observeVideoSeconds(clock, 5.1, 5.5),
      // <video loop>가 끝에 닿아 0으로 되돌린 순간
      observeVideoSeconds(clock, 0.6, 5.5),
      observeVideoSeconds(clock, 3.6, 5.5),
      observeVideoSeconds(clock, 0.1, 5.5),
    ];

    for (let i = 1; i < seen.length; i += 1) {
      expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    }
    // 두 번째 바퀴는 지난 바퀴 길이(5.5초)만큼 더한 값이다.
    expect(seen[3]).toBeCloseTo(5.5 + 0.6, 5);
    expect(seen[5]).toBeCloseTo(11 + 0.1, 5);
  });

  it("영상 길이를 모르면 반복을 세지 않고 위치만 쓴다", () => {
    const clock = createLoopClock();
    observeVideoSeconds(clock, 4, null);
    expect(observeVideoSeconds(clock, 0.5, null)).toBe(0.5);
  });

  it("탐색 바로 누적을 버리고 이동한 지점부터 다시 센다", () => {
    const clock = createLoopClock();
    observeVideoSeconds(clock, 4, 10);
    observeVideoSeconds(clock, 0.5, 10);
    expect(observeVideoSeconds(clock, 1.5, 10)).toBeCloseTo(11.5, 5);

    resetLoopClock(clock, 2);
    expect(observeVideoSeconds(clock, 2.4, 10)).toBeCloseTo(2.4, 5);
    // 이동 직후의 작은 후퇴(0.5초 미만)는 반복으로 세지 않는다.
    expect(observeVideoSeconds(clock, 1.9, 10)).toBeCloseTo(1.9, 5);
  });

  it("숫자가 아닌 위치가 들어오면 마지막 누적값을 유지한다", () => {
    const clock = createLoopClock();
    observeVideoSeconds(clock, 3.2, 10);
    expect(observeVideoSeconds(clock, Number.NaN, 10)).toBe(3.2);
  });
});
