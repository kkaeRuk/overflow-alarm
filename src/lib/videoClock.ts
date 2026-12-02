// 반복 재생(loop)되는 샘플 영상의 시간축.
//
// `<video loop>`는 끝에 닿으면 currentTime을 0으로 되돌린다. 그 값을 그대로 로그·위험도 차트의
// t축으로 쓰면 반복될 때마다 t가 0으로 돌아가, 앞서 쌓은 판정과 뒤섞여 차트가 왼쪽으로 꺾이고
// 로그 번호(id)도 겹친다(2026-12-02 샘플 반복 재생 요청과 함께 생긴 문제).
// 그래서 지난 반복(lap)의 영상 초를 누적해 t가 단조 증가하게 만든다. 실제 시계가 아니라
// "이 세션에서 영상이 흘러온 누적 초"다(0.5x면 실제 시간의 절반씩 늘어난다).

export interface LoopClock {
  /** 지난 반복까지 누적한 영상 초 */
  base: number;
  /** 마지막으로 관측한 재생 위치(초) */
  last: number;
  /** 한 번이라도 관측했는지(첫 관측은 반복으로 보지 않는다) */
  ready: boolean;
}

/**
 * 반복으로 볼 위치 후퇴 폭(초). 반복 재생이면 영상 끝에서 0 근처로 크게 떨어지고,
 * 정상 재생의 3초 간격 관측에서는 이보다 작게만 움직인다.
 */
export const LOOP_WRAP_EPSILON_SEC = 0.5;

export function createLoopClock(): LoopClock {
  return { base: 0, last: 0, ready: false };
}

/**
 * 관측한 재생 위치를 누적 영상 초로 바꾼다.
 * 위치가 뒤로 크게 돌아갔으면(반복 재생이 한 바퀴 돈 것) 영상 길이만큼 base를 더한다.
 * 사용자가 탐색 바로 위치를 옮긴 경우는 `resetLoopClock()`으로 누적을 버린 뒤 부른다
 * (뒤로 감기와 반복을 관측만으로는 구분할 수 없기 때문).
 */
export function observeVideoSeconds(
  clock: LoopClock,
  currentTime: number,
  durationSec: number | null,
): number {
  if (!Number.isFinite(currentTime) || currentTime < 0) {
    return clock.base + Math.max(0, clock.last);
  }
  if (!clock.ready) {
    clock.ready = true;
    clock.last = currentTime;
    return clock.base + currentTime;
  }
  const duration =
    durationSec !== null && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null;
  if (currentTime + LOOP_WRAP_EPSILON_SEC < clock.last && duration !== null) {
    clock.base += duration;
  }
  clock.last = currentTime;
  return clock.base + currentTime;
}

/** 탐색 바 이동·클립 교체·처음으로: 누적을 버리고 그 지점부터 다시 센다. */
export function resetLoopClock(clock: LoopClock, seconds: number): void {
  clock.base = 0;
  clock.last = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  clock.ready = true;
}
