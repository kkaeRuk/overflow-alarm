import { describe, expect, it } from "vitest";

import { MOCK_RISK_CENTER, MOCK_SESSION } from "@/lib/config";
import { buildMockFrame, buildMockSession, mockRiskAt, stateAt } from "@/lib/mockSession";

describe("모의 세션 구간", () => {
  it("설계서 §4.3의 구간 경계와 정확히 일치한다", () => {
    expect(stateAt(0)).toBe("S0");
    expect(stateAt(24)).toBe("S0");
    expect(stateAt(25)).toBe("S1");
    expect(stateAt(44)).toBe("S1");
    expect(stateAt(45)).toBe("S2");
    expect(stateAt(69)).toBe("S2");
    expect(stateAt(70)).toBe("S3");
    expect(stateAt(84)).toBe("S3");
    expect(stateAt(85)).toBe("S2");
    expect(stateAt(89)).toBe("S2");
  });

  it("90초 전체가 1초 간격으로 만들어진다", () => {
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
  });
});
