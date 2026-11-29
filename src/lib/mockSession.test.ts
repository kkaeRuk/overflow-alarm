import { describe, expect, it } from "vitest";

import { MOCK_RISK_CENTER, MOCK_SESSION, STATES, STATE_ORDER } from "@/lib/config";
import {
  PROBS_BY_STATE,
  buildMockFrame,
  buildMockSession,
  mockCaptionTextAt,
  mockRiskAt,
  stateAt,
} from "@/lib/mockSession";

describe("모의 세션 구간", () => {
  it("구간 경계와 정확히 일치한다(S4 탄화 단계 포함)", () => {
    expect(stateAt(0)).toBe("S0");
    expect(stateAt(24)).toBe("S0");
    expect(stateAt(25)).toBe("S1");
    expect(stateAt(44)).toBe("S1");
    expect(stateAt(45)).toBe("S2");
    expect(stateAt(69)).toBe("S2");
    expect(stateAt(70)).toBe("S3");
    expect(stateAt(84)).toBe("S3");
    expect(stateAt(85)).toBe("S2");
    expect(stateAt(94)).toBe("S2");
    expect(stateAt(95)).toBe("S4");
    expect(stateAt(109)).toBe("S4");
  });

  it("110초 전체가 1초 간격으로 만들어진다", () => {
    const frames = buildMockSession();
    expect(frames).toHaveLength(MOCK_SESSION.durationSec);
    expect(frames[0].log.t).toBe(0);
    expect(frames[frames.length - 1].log.t).toBe(MOCK_SESSION.durationSec - 1);
  });

  it("S3 구간의 위험도는 위험 기준선(85) 이상이다", () => {
    for (let t = 70; t < 85; t += 1) {
      expect(mockRiskAt(t)).toBeGreaterThanOrEqual(85);
    }
  });

  it("S4 구간의 위험도는 S3보다 높고 90 이상이다", () => {
    for (let t = 95; t < MOCK_SESSION.durationSec; t += 1) {
      expect(mockRiskAt(t)).toBeGreaterThanOrEqual(90);
    }
  });

  it("S0 구간의 위험도는 주의 기준선(60)을 넘지 않는다", () => {
    for (let t = 0; t < 25; t += 1) {
      expect(mockRiskAt(t)).toBeLessThan(60);
    }
  });

  it("같은 초는 항상 같은 값을 만든다(리셋해도 같은 화면)", () => {
    expect(buildMockFrame(52)).toEqual(buildMockFrame(52));
    expect(buildMockFrame(0).judgement.risk).toBe(buildMockFrame(0).judgement.risk);
  });

  it("모의 위험도 중심값은 상태표의 중앙값을 쓴다", () => {
    expect(MOCK_RISK_CENTER.S0).toBe(10);
    expect(MOCK_RISK_CENTER.S1).toBe(32);
    expect(MOCK_RISK_CENTER.S2).toBe(57);
    expect(MOCK_RISK_CENTER.S3).toBe(92);
    expect(MOCK_RISK_CENTER.S4).toBe(98);
  });
});

describe("5단계 분류 체계(S0~S4)", () => {
  it("단계 목록·표시 이름·아이콘이 모두 S4까지 갖춰져 있다", () => {
    expect(STATE_ORDER).toEqual(["S0", "S1", "S2", "S3", "S4"]);
    expect(STATES.S4.labelKo).toBe("탄화 위험");
    expect(STATES.S4.actionKo).toBe("불 끄고 환기");
    // 색만으로 구분하지 않도록 S4는 S3와 다른 아이콘(연기)을 쓴다.
    expect(STATES.S4.icon).toBe("smoke");
    expect(STATES.S4.icon).not.toBe(STATES.S3.icon);
  });

  it("모든 단계의 확률 분포는 5개 값이고 합이 1이다", () => {
    for (const code of STATE_ORDER) {
      const probs = PROBS_BY_STATE[code];
      expect(Object.keys(probs)).toHaveLength(STATE_ORDER.length);
      const sum = STATE_ORDER.reduce((acc, key) => acc + probs[key], 0);
      expect(sum).toBeCloseTo(1, 6);
    }
  });

  it("S4 캡션은 졸아듦·눌어붙음·연기를 말하고 근거에 연기가 있다", () => {
    const frame = buildMockFrame(100);
    expect(frame.log.state).toBe("S4");
    expect(frame.log.captionKo).toMatch(/졸아|눌어붙/);
    expect(frame.log.captionKo).toContain("연기");
    expect(frame.log.evidence.smoke.present).toBe(true);
    expect(frame.log.evidence.potBottom).toBe("blackened");
  });

  it("모의 캡션은 관찰 문장이고 픽셀 수치(%)를 쓰지 않는다", () => {
    const frames = buildMockSession();
    for (const frame of frames) {
      expect(frame.log.captionKo).not.toContain("%");
      expect(frame.log.captionKo).not.toContain("ROI");
      expect(frame.log.captionKo.trim().length).toBeGreaterThan(10);
    }
  });

  it("같은 구간에서도 캡션이 몇 초마다 바뀐다", () => {
    // 0~25초 S0 구간 안에서 최소 세 문장이 번갈아 나온다.
    const captions = new Set<string>();
    for (let t = 0; t < 25; t += 1) captions.add(buildMockFrame(t).log.captionKo);
    expect(captions.size).toBeGreaterThanOrEqual(3);
    expect(mockCaptionTextAt(0).ko).not.toBe(mockCaptionTextAt(4).ko);
  });
});
