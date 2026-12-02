import { describe, expect, it, vi } from "vitest";

import {
  VLM_PROMPT,
  buildGeminiRequest,
  buildOpenAiRequest,
  defaultModel,
  loadVlmConfig,
  parsePotPresent,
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

describe("기준 프레임과 두 장 비교", () => {
  const BASELINE = "data:image/jpeg;base64,QkFTRQ==";

  it("프롬프트가 Image 1(기준)·Image 2(현재)와 탄화 판정 규칙을 밝힌다", () => {
    expect(VLM_PROMPT).toContain("Image 1");
    expect(VLM_PROMPT).toContain("Image 2");
    expect(VLM_PROMPT).toContain("기준 프레임");
    expect(VLM_PROMPT).toContain("현재 프레임");
    // 이미 있던 그을음·검은 코팅·무쇠는 탄화가 아니라는 규칙
    for (const word of ["그을음", "코팅", "무쇠"]) {
      expect(VLM_PROMPT).toContain(word);
    }
    // S4는 "물이 졸아 없어짐 + 새 검은 변화/연기" 또는 "불투명 액체의 갈변·눌어붙음"일 때
    expect(VLM_PROMPT).toContain("S4(탄화 위험)는 Image 1(기준)에 없던 탄화·갈변 징후");
    expect(VLM_PROMPT).toContain("smoke.present=true");
    // pot_present는 현재 프레임만 보고 판단한다.
    expect(VLM_PROMPT).toContain("pot_present는 Image 2(현재 프레임)만 보고");
  });

  it("크림·우유·국물 같은 액체를 붓는 장면은 S0이고, 캡션에 단서를 빠뜨리지 않게 한다", () => {
    // 액체 종류를 밝히고 기포·거품·수증기·연기·바닥 상태를 항상 적으라는 규칙
    for (const word of ["크림", "우유", "국물", "액체"]) {
      expect(VLM_PROMPT).toContain(word);
    }
    expect(VLM_PROMPT).toContain("기포 유무, 거품·액면 높이, 수증기·연기 유무, 냄비 바닥 상태");
    // 흰 액체를 거품(S3)·탄화(S4)로 보지 않는다.
    expect(VLM_PROMPT).toContain("S0(안전)다");
    expect(VLM_PROMPT).toContain("액체를 붓는 동작만으로는 단계를 올리지 않는다");
  });

  it("수면(액면)이 내려가며 내벽에 남은 눌어붙은 띠·물때 자국도 S4 근거로 삼는다", () => {
    // 2026-12-02 사용자 요청: 끓던 물이 줄면 거품이 먼저 사라져 액면이 잔잔해지고, 내벽에 눌어붙은 띠·물때
    // 자국만 남는다. 캡션에 이 자국을 적게 하고, 불릿 세 번째 S4 경로로 판정하게 한다.
    expect(VLM_PROMPT).toContain("냄비 안쪽 벽면(내벽)");
    expect(VLM_PROMPT).toContain("말라붙은 물때");
    expect(VLM_PROMPT).toContain("눌어붙은 띠(잔여물)");
    // S4 판정 경로가 둘 → 셋이 되었고, 세 번째가 수면 감소 + 내벽 자국이다.
    expect(VLM_PROMPT).toContain("다음 셋 중 하나에 해당하면 S4다");
    expect(VLM_PROMPT).toContain("(3) 수면(액면)이 Image 1보다 낮아졌고");
    expect(VLM_PROMPT).toContain("눌어붙은 띠(잔여물)가 새로 드러났다면 S4다");
    // 거품이 없어 잔잔해 보여도 S0로 두지 않는다.
    expect(VLM_PROMPT).toContain("거품이 줄어 액면이 잔잔해 보여도 S0(안전)로 두지 않는다");
    // 액체가 남아 있어도 내벽 자국이 있으면 S4라는 예외를 밝힌다.
    expect(VLM_PROMPT).toContain("냄비 안쪽 벽에 눌어붙은 띠나 수면 감소 자국도 없으면 S4가 아니다");
    // 캡션에는 지금 보이는 자국으로만 적게 한다(기준 비교 금지 규칙은 그대로).
    expect(VLM_PROMPT).toContain("냄비 안쪽 벽의 물때·눌어붙은 띠 자국");
    expect(VLM_PROMPT).toContain("기준과 견주는 말은 쓰지 않는다");
    // 빈 냄비 그을음 오탐을 막는 기준 프레임 규칙은 유지된다.
    expect(VLM_PROMPT).toContain("Image 1(기준)에 이미 있던 그을음");
  });

  it("불투명한 액체(생크림·소스)의 갈변·눌어붙음도 S4로 판정하게 한다", () => {
    // 2026-12-02 사용자 지적: 생크림이 바닥을 덮어 금속 바닥이 안 드러나면 S4를 못 낸다.
    // 바닥이 드러나지 않아도 표면·가장자리 갈변·눌어붙음이면 S4라는 두 번째 경로를 반드시 둔다.
    expect(VLM_PROMPT).toContain("불투명한 액체");
    expect(VLM_PROMPT).toContain("바닥이 드러나지 않아도");
    expect(VLM_PROMPT).toContain("표면이나 냄비 가장자리에 뚜렷하면 S4다");
    expect(VLM_PROMPT).toContain("연기가 약하거나 거의 없어도 된다");
    // 캡션에도 액체 표면·가장자리의 색 변화와 눌어붙은 자국을 적게 한다(임베딩 입력이 캡션이다).
    expect(VLM_PROMPT).toContain("불투명한 액체(크림·우유·소스·국물)가 담긴 장면이면");
    expect(VLM_PROMPT).toContain("눌어붙은 자국이 있는지도 caption_ko에 적는다");
    // 기준 프레임 규칙(빈 냄비 그을음 오탐 방지)은 그대로 유지된다.
    expect(VLM_PROMPT).toContain("Image 1(기준)에 이미 있던 그을음");
  });

  it("캡션에 기준 프레임과 견주는 말을 쓰지 않게 한다(기준과 비슷하다 → S0 오독 방지)", () => {
    // "바닥과 기준은 비슷하다"를 캡션에 적게 하면 임베딩이 변화 없음으로 읽어 S2를 S0로 뒤집었다(2026-12-01).
    expect(VLM_PROMPT).toContain("'기준과 비슷하다', '기준 대비', '기준보다 검어졌다', '변화 없음'");
    expect(VLM_PROMPT).toContain("기준 비교는 potBottom·smoke 판정에만 쓰는 내부 규칙이다");
    // 캡션에는 지금 보이는 상태만 적게 한다.
    expect(VLM_PROMPT).toContain("caption_ko에는 지금 화면에서 보이는 상태만 적는다");
    // 예전에 캡션에 기준 비교를 지시하던 문장은 사라졌다.
    expect(VLM_PROMPT).not.toContain("caption_ko에는 바닥이 '기준과 비슷하다'인지");
  });

  it("OpenAI 요청은 기준 프레임을 Image 1로 먼저 넣는다", () => {
    const body = JSON.parse(buildOpenAiRequest(OPENAI, DATA_URL, BASELINE).body);
    const content = body.messages[1].content as Array<Record<string, unknown>>;
    const images = content.filter((part) => part.type === "image_url");
    expect(images).toHaveLength(2);
    expect((images[0].image_url as Record<string, unknown>).url).toBe(BASELINE);
    expect((images[1].image_url as Record<string, unknown>).url).toBe(DATA_URL);
    // 이미지 앞에 무엇인지 밝히는 라벨이 붙는다.
    const texts = content.filter((part) => part.type === "text").map((part) => String(part.text));
    expect(texts.join(" ")).toContain("Image 1 — 기준 프레임");
    expect(texts.join(" ")).toContain("Image 2 — 현재 프레임");
    expect(texts[0]).toContain("두 장을 비교");
  });

  it("기준 프레임이 없거나 빈 값이면 지금처럼 한 장만 보낸다", () => {
    for (const baseline of [undefined, null, "  "]) {
      const body = JSON.parse(buildOpenAiRequest(OPENAI, DATA_URL, baseline).body);
      const content = body.messages[1].content as Array<Record<string, unknown>>;
      expect(content.filter((part) => part.type === "image_url")).toHaveLength(1);
      expect(content[1]).toEqual({ type: "image_url", image_url: { url: DATA_URL, detail: "high" } });
    }
  });

  it("현재 프레임(Image 2)은 detail high로, 기준 프레임(Image 1)은 low로 보낸다", () => {
    // low(512×512)로 내려 보내면 밝은 크림 표면의 얇은 갈변·연기가 뭉개져 S4를 놓쳤다(2026-12-02).
    const body = JSON.parse(buildOpenAiRequest(OPENAI, DATA_URL, BASELINE).body);
    const content = body.messages[1].content as Array<Record<string, unknown>>;
    const images = content.filter((part) => part.type === "image_url");
    expect((images[0].image_url as Record<string, unknown>).detail).toBe("low");
    expect((images[1].image_url as Record<string, unknown>).detail).toBe("high");

    const single = JSON.parse(buildOpenAiRequest(OPENAI, DATA_URL).body);
    const singleImages = (single.messages[1].content as Array<Record<string, unknown>>).filter(
      (part) => part.type === "image_url",
    );
    expect((singleImages[0].image_url as Record<string, unknown>).detail).toBe("high");
  });

  it("Gemini 요청도 기준 프레임을 먼저, 현재 프레임을 다음에 넣는다", () => {
    const body = JSON.parse(buildGeminiRequest(GEMINI, DATA_URL, BASELINE).body);
    const parts = body.contents[0].parts as Array<Record<string, unknown>>;
    const images = parts.filter((part) => part.inline_data);
    expect(images).toHaveLength(2);
    expect((images[0].inline_data as Record<string, unknown>).data).toBe("QkFTRQ==");
    expect((images[1].inline_data as Record<string, unknown>).data).toBe("QUJD");
    expect(parts[0].text).toContain("S0~S4");
  });

  it("requestVlm에 기준 프레임을 주면 두 장이 본문에 들어간다", async () => {
    const fetchImpl = vi.fn(async () =>
      fakeResponse({ choices: [{ message: { content: JSON_REPLY } }] }),
    ) as unknown as typeof fetch;

    await requestVlm(OPENAI, DATA_URL, { fetchImpl, baselineDataUrl: BASELINE });
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse(String(init.body));
    const images = (body.messages[1].content as Array<Record<string, unknown>>).filter(
      (part) => part.type === "image_url",
    );
    expect(images).toHaveLength(2);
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

describe("냄비 유무(pot_present)", () => {
  it("프롬프트가 조리 용기 기준과 미탐지 기준을 밝힌다", () => {
    expect(VLM_PROMPT).toContain("pot_present");
    for (const word of ["냄비", "프라이팬", "주전자", "뚝배기"]) {
      expect(VLM_PROMPT).toContain(word);
    }
    expect(VLM_PROMPT).toContain("사람");
    expect(VLM_PROMPT).toContain("책상");
    // 아직 끓기 전(S0)의 냄비 내부도 조리 장면(true)이라는 기준이 들어 있다.
    expect(VLM_PROMPT).toContain("잔잔");
    expect(VLM_PROMPT).toContain("S0");
  });

  it("pot_present=false면 미탐지로 읽고 위험도를 0으로 둔다", () => {
    const judgement = parseVlmJudgement(
      JSON.stringify({
        pot_present: false,
        state: "S0",
        risk: 92,
        confidence: 0.8,
        caption_ko: "책상과 키보드가 보이며 냄비가 없습니다.",
        caption_en: "A desk and keyboard are visible; there is no pot.",
      }),
    );
    expect(judgement.potPresent).toBe(false);
    expect(judgement.risk).toBe(0);
    expect(judgement.captionKo).toBe("책상과 키보드가 보이며 냄비가 없습니다.");
    expect(judgement.state).toBe("S0");
  });

  it("상태가 없어도 pot_present=false면 S0로 둔다(미탐지 표시는 pot_present가 결정)", () => {
    const judgement = parseVlmJudgement(
      JSON.stringify({ pot_present: false, caption_ko: "빈 식탁이 보입니다." }),
    );
    expect(judgement.potPresent).toBe(false);
    expect(judgement.state).toBe("S0");
    expect(judgement.risk).toBe(0);
  });

  it("문자열 \"false\"와 cooking_target_present 별칭도 읽는다", () => {
    expect(parsePotPresent("false")).toBe(false);
    expect(parsePotPresent("true")).toBe(true);
    expect(parsePotPresent(undefined)).toBeUndefined();
    const judgement = parseVlmJudgement(
      JSON.stringify({ cooking_target_present: "false", caption_ko: "사람만 보입니다." }),
    );
    expect(judgement.potPresent).toBe(false);
  });

  it("키가 없으면 예전 응답 그대로 조리 장면(true)으로 본다", () => {
    expect(parseVlmJudgement(JSON_REPLY).potPresent).toBe(true);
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
