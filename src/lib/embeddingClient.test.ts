import { describe, expect, it, vi } from "vitest";

import {
  buildGeminiEmbeddingRequest,
  buildOpenAiEmbeddingRequest,
  defaultEmbeddingModel,
  parseEmbeddings,
  requestEmbeddings,
  toEmbeddingConfig,
  type EmbeddingConfig,
} from "@/lib/embeddingClient";
import type { VlmConfig } from "@/lib/vlmClient";

const OPENAI: EmbeddingConfig = {
  provider: "openai",
  model: "text-embedding-3-small",
  apiKey: "sk-test-1234",
};

const GEMINI: EmbeddingConfig = {
  provider: "gemini",
  model: "text-embedding-004",
  apiKey: "AIza-test",
};

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

describe("임베딩 설정", () => {
  it("VLM 설정과 같은 제공자·키로 임베딩 모델을 고른다", () => {
    const vlm: VlmConfig = { provider: "openai", model: "gpt-4o-mini", apiKey: " sk-abc " };
    expect(toEmbeddingConfig(vlm)).toEqual({
      provider: "openai",
      model: "text-embedding-3-small",
      apiKey: "sk-abc",
    });
  });

  it("키가 없거나 제공자가 없으면 null이다", () => {
    expect(toEmbeddingConfig({ provider: "none", model: "", apiKey: "sk-x" })).toBeNull();
    expect(toEmbeddingConfig({ provider: "openai", model: "", apiKey: "   " })).toBeNull();
  });

  it("제공자별 기본 임베딩 모델명", () => {
    expect(defaultEmbeddingModel("openai")).toBe("text-embedding-3-small");
    expect(defaultEmbeddingModel("gemini")).toBe("text-embedding-004");
  });
});

describe("요청 만들기", () => {
  it("OpenAI는 /v1/embeddings에 모델과 입력 배열을 보낸다", () => {
    const request = buildOpenAiEmbeddingRequest(OPENAI, ["문장 하나", "문장 둘"]);
    expect(request.url).toBe("https://api.openai.com/v1/embeddings");
    expect(request.headers.Authorization).toBe("Bearer sk-test-1234");
    const body = JSON.parse(request.body) as { model: string; input: string[] };
    expect(body.model).toBe("text-embedding-3-small");
    expect(body.input).toEqual(["문장 하나", "문장 둘"]);
  });

  it("Gemini는 batchEmbedContents로 보내고 키를 헤더에 둔다(URL에 남기지 않는다)", () => {
    const request = buildGeminiEmbeddingRequest(GEMINI, ["문장 하나"]);
    expect(request.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:batchEmbedContents",
    );
    expect(request.url).not.toContain("AIza-test");
    expect(request.headers["x-goog-api-key"]).toBe("AIza-test");
    const body = JSON.parse(request.body) as {
      requests: Array<{ model: string; content: { parts: Array<{ text: string }> } }>;
    };
    expect(body.requests).toHaveLength(1);
    expect(body.requests[0].model).toBe("models/text-embedding-004");
    expect(body.requests[0].content.parts[0].text).toBe("문장 하나");
  });
});

describe("응답 파싱", () => {
  it("OpenAI 응답은 index 순서로 정렬해 꺼낸다", () => {
    const vectors = parseEmbeddings(
      "openai",
      {
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      },
      2,
    );
    expect(vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  it("Gemini 응답은 embeddings[].values를 쓴다", () => {
    const vectors = parseEmbeddings("gemini", { embeddings: [{ values: [0.1, 0.2] }] }, 1);
    expect(vectors).toEqual([[0.1, 0.2]]);
  });

  it("개수가 다르거나 벡터가 비면 형식 오류로 본다", () => {
    expect(() => parseEmbeddings("openai", { data: [{ embedding: [1] }] }, 2)).toThrow(
      "개수가 다릅니다",
    );
    expect(() => parseEmbeddings("gemini", { embeddings: [{ values: [] }] }, 1)).toThrow(
      "벡터가 비었습니다",
    );
    expect(() => parseEmbeddings("openai", {}, 1)).toThrow("data가 없습니다");
  });
});

describe("임베딩 호출", () => {
  it("OpenAI를 부르고 벡터를 돌려준다", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [{ index: 0, embedding: [1, 2, 3] }] }));
    const vectors = await requestEmbeddings(OPENAI, ["문장"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(vectors).toEqual([[1, 2, 3]]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v1/embeddings");
    expect(String(init.body)).toContain("문장");
  });

  it("Gemini도 같은 방식으로 부른다", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ embeddings: [{ values: [4, 5] }] }));
    const vectors = await requestEmbeddings(GEMINI, ["문장"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(vectors).toEqual([[4, 5]]);
  });

  it("HTTP 실패는 예외로 던지고 메시지에 키를 넣지 않는다", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: "invalid api key" } }, 401),
    );
    await expect(
      requestEmbeddings(OPENAI, ["문장"], { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 401/);

    try {
      await requestEmbeddings(OPENAI, ["문장"], {
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
    } catch (error) {
      expect((error as Error).message).not.toContain(OPENAI.apiKey);
    }
  });

  it("키가 없으면 호출하지 않는다", async () => {
    const fetchImpl = vi.fn();
    await expect(
      requestEmbeddings(
        { ...OPENAI, apiKey: "  " },
        ["문장"],
        { fetchImpl: fetchImpl as unknown as typeof fetch },
      ),
    ).rejects.toThrow("키가 없습니다");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("빈 입력은 호출 없이 빈 배열을 돌려준다", async () => {
    const fetchImpl = vi.fn();
    expect(
      await requestEmbeddings(OPENAI, [], { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
