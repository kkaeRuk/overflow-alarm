import { describe, expect, it, vi } from "vitest";

import {
  buildGeminiRequest,
  buildOpenAiRequest,
  defaultModel,
  loadVlmConfig,
  parseVlmJudgement,
  requestVlm,
  saveVlmConfig,
  toVlmConfig,
  type VlmConfig,
} from "@/lib/vlmClient";

const OPENAI: VlmConfig = { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test" };
const GEMINI: VlmConfig = { provider: "gemini", model: "gemini-2.0-flash", apiKey: "AIza-test" };
const DATA_URL = "data:image/jpeg;base64,QUJD";

const JSON_REPLY = JSON.stringify({
  state: "S2",
  risk: 63,
  confidence: 0.71,
  caption_ko: "표면 전체에서 큰 기포가 터지고 수증기가 올라온다.",
  caption_en: "Large bubbles burst across the surface and steam rises.",
  evidence: {
    bubbles: { size: "large", density: "dense" },
    surface: "rolling",
    foamHeight: "low",
    steam: "plume",
    smoke: { present: false, color: "none" },
    potBottom: "normal",
    spill: { present: false, location: "none" },
  },
});

function fakeResponse(payload: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

describe("요청 만들기", () => {
  it("OpenAI는 chat/completions에 모델·이미지·JSON 응답 형식을 넣는다", () => {
    const request = buildOpenAiRequest(OPENAI, DATA_URL);
    expect(request.url).toContain("api.openai.com");
    expect(request.headers.Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(request.body);
    expect(body.model).toBe("gpt-4o-mini");
    expect(body.response_format.type).toBe("json_object");
    expect(body.messages[1].content[1].image_url.url).toBe(DATA_URL);
    expect(body.messages[0].content).toContain("S0~S4");
  });

  it("Gemini는 헤더로 키를 보내고 base64만 inline_data에 넣는다", () => {
    const request = buildGeminiRequest(GEMINI, DATA_URL);
    expect(request.url).toContain("gemini-2.0-flash:generateContent");
    expect(request.url).not.toContain("AIza-test");
    expect(request.headers["x-goog-api-key"]).toBe("AIza-test");
    const body = JSON.parse(request.body);
    const imagePart = body.contents[0].parts.find((part: Record<string, unknown>) => part.inline_data);
    expect(imagePart.inline_data.data).toBe("QUJD");
    expect(imagePart.inline_data.mime_type).toBe("image/jpeg");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
  });
});

describe("응답 해석", () => {
  it("JSON을 상태·위험도·캡션·근거로 바꾼다", () => {
    const judgement = parseVlmJudgement(JSON_REPLY);
    expect(judgement.state).toBe("S2");
    expect(judgement.risk).toBe(63);
    expect(judgement.captionKo).toContain("큰 기포");
    expect(judgement.evidence.foamHeight).toBe("low");
  });

  it("코드블록에 싸인 응답도 읽는다", () => {
    const judgement = parseVlmJudgement("```json\n" + JSON_REPLY + "\n```");
    expect(judgement.state).toBe("S2");
  });

  it("범위를 벗어난 위험도는 0~100으로 자른다", () => {
    const judgement = parseVlmJudgement(JSON.stringify({ ...JSON.parse(JSON_REPLY), risk: 180 }));
    expect(judgement.risk).toBe(100);
  });

  it("상태가 없으면 예외를 던져 휴리스틱 폴백을 부른다", () => {
    expect(() => parseVlmJudgement(JSON.stringify({ risk: 10, caption_ko: "x" }))).toThrow();
  });

  it("한국어 캡션이 없으면 예외를 던진다", () => {
    expect(() => parseVlmJudgement(JSON.stringify({ state: "S1" }))).toThrow();
  });

  it("JSON이 아니면 예외를 던진다", () => {
    expect(() => parseVlmJudgement("팔팔 끓는 중입니다")).toThrow();
  });

  it("근거가 빠져도 상태 기본 근거로 채운다", () => {
    const judgement = parseVlmJudgement(
      JSON.stringify({ state: "S3", caption_ko: "거품이 넘칠 듯하다." }),
    );
    expect(judgement.evidence.foamHeight).toBe("near_rim");
    expect(judgement.evidence.spill.present).toBe(true);
    expect(judgement.risk).toBe(90); // 상태 기본 위험도
  });
});

describe("호출", () => {
  it("OpenAI 응답을 판정으로 돌려준다", async () => {
    const fetchImpl = vi.fn(async () =>
      fakeResponse({ choices: [{ message: { content: JSON_REPLY } }] }),
    ) as unknown as typeof fetch;

    const judgement = await requestVlm(OPENAI, DATA_URL, { fetchImpl });
    expect(judgement.state).toBe("S2");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toContain("openai.com");
    expect(init.method).toBe("POST");
  });

  it("Gemini 응답을 판정으로 돌려준다", async () => {
    const fetchImpl = vi.fn(async () =>
      fakeResponse({ candidates: [{ content: { parts: [{ text: JSON_REPLY }] } }] }),
    ) as unknown as typeof fetch;

    const judgement = await requestVlm(GEMINI, DATA_URL, { fetchImpl });
    expect(judgement.state).toBe("S2");
    expect(judgement.confidence).toBeCloseTo(0.71, 2);
  });

  it("HTTP 오류는 상태 코드를 담은 예외로 바꾼다", async () => {
    const fetchImpl = vi.fn(async () =>
      fakeResponse({ error: { message: "invalid api key" } }, false, 401),
    ) as unknown as typeof fetch;

    await expect(requestVlm(OPENAI, DATA_URL, { fetchImpl })).rejects.toThrow(/401/);
  });

  it("키가 없으면 호출하지 않는다", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(
      requestVlm({ ...OPENAI, apiKey: "  " }, DATA_URL, { fetchImpl }),
    ).rejects.toThrow(/키/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("설정 저장", () => {
  it("localStorage에 저장하고 그대로 읽는다", () => {
    window.localStorage.clear();
    saveVlmConfig(OPENAI);
    expect(loadVlmConfig()).toEqual(OPENAI);
  });

  it("저장된 값이 깨졌으면 빈 설정으로 돌아간다", () => {
    window.localStorage.clear();
    window.localStorage.setItem("overflow-alarm:vlm", "{not json");
    expect(loadVlmConfig().provider).toBe("none");
  });

  it("제공자가 없거나 키가 비면 VLM을 부르지 않는다(null)", () => {
    expect(toVlmConfig({ provider: "none", model: "", apiKey: "" })).toBeNull();
    expect(toVlmConfig({ provider: "openai", model: "", apiKey: "" })).toBeNull();
    expect(toVlmConfig({ provider: "openai", model: "", apiKey: "sk" })?.model).toBe(
      defaultModel("openai"),
    );
  });
});
