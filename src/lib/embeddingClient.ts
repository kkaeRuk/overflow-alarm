// 의미 임베딩 클라이언트(설계서 §3.4 (D), §3.6).
// VLM이 만든 한국어 캡션 문장과 5개 상태 프로토타입 문장을 같은 임베딩 공간에 놓기 위해
// 제공자 임베딩 API를 브라우저에서 직접 부른다(정적 배포라 서버 라우트가 없다).
// 키는 vlmClient와 같은 localStorage 값을 그대로 쓰고, 여기서도 저장·로그·화면 표시하지 않는다.
// 실패하면 예외를 던지고, 부르는 쪽(livePipeline)이 VLM state_hint로 안전 폴백한다.

import { EMBEDDING } from "./config";
import type { VlmConfig, VlmProvider } from "./vlmClient";

export type EmbeddingProvider = Exclude<VlmProvider, "none">;

export interface EmbeddingConfig {
  provider: EmbeddingProvider;
  model: string;
  apiKey: string;
}

/** 제공자별 임베딩 모델(설계서·요청서에 적힌 값 그대로). */
export function defaultEmbeddingModel(provider: EmbeddingProvider): string {
  return EMBEDDING.models[provider];
}

/**
 * VLM 설정에서 임베딩 구성을 끌어낸다. VLM과 같은 제공자·키를 쓰고 모델만 임베딩 모델이다.
 * 키가 없거나 제공자가 없으면 null(=임베딩 판정 불가).
 */
export function toEmbeddingConfig(config: VlmConfig): EmbeddingConfig | null {
  if (config.provider === "none") return null;
  const apiKey = config.apiKey.trim();
  if (!apiKey) return null;
  return { provider: config.provider, model: defaultEmbeddingModel(config.provider), apiKey };
}

export function buildOpenAiEmbeddingRequest(config: EmbeddingConfig, texts: string[]) {
  return {
    url: EMBEDDING.openaiUrl,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({ model: config.model, input: texts }),
  };
}

export function buildGeminiEmbeddingRequest(config: EmbeddingConfig, texts: string[]) {
  return {
    // 키를 URL 쿼리에 남기지 않도록 헤더로 보낸다(vlmClient와 같은 방식).
    url: `${EMBEDDING.geminiUrl}/${encodeURIComponent(config.model)}:batchEmbedContents`,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.apiKey,
    },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${config.model}`,
        content: { parts: [{ text }] },
      })),
    }),
  };
}

function asVector(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const vector = value.map((item) => Number(item));
  if (vector.some((item) => !Number.isFinite(item))) return null;
  return vector;
}

/**
 * 제공자 응답에서 임베딩 배열을 꺼낸다. 요청한 문장 수와 다르면 형식 오류로 본다.
 * (조용히 0벡터를 채우면 판정이 엉뚱해지므로 예외를 던져 폴백하게 한다.)
 */
export function parseEmbeddings(
  provider: EmbeddingProvider,
  payload: unknown,
  expected: number,
): number[][] {
  const data = payload as Record<string, unknown>;

  if (provider === "openai") {
    const rows = data.data as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(rows)) throw new Error("임베딩 응답에 data가 없습니다.");
    // index가 있으면 순서를 맞춘다(없으면 받은 순서).
    const ordered = [...rows].sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0));
    const vectors = ordered.map((row) => asVector(row.embedding));
    if (vectors.some((vector) => vector === null)) {
      throw new Error("임베딩 응답의 벡터가 비었습니다.");
    }
    const result = vectors as number[][];
    if (result.length !== expected) {
      throw new Error(`임베딩 응답 개수가 다릅니다(${result.length}/${expected}).`);
    }
    return result;
  }

  const rows = data.embeddings as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(rows)) throw new Error("임베딩 응답에 embeddings가 없습니다.");
  const vectors = rows.map((row) => asVector(row.values));
  if (vectors.some((vector) => vector === null)) {
    throw new Error("임베딩 응답의 벡터가 비었습니다.");
  }
  const result = vectors as number[][];
  if (result.length !== expected) {
    throw new Error(`임베딩 응답 개수가 다릅니다(${result.length}/${expected}).`);
  }
  return result;
}

/**
 * 문장 여러 개를 한 번에 임베딩한다(프로토타입 5개는 최초 1회만, 그 뒤로는 캡션 1문장씩).
 * 실패하면(키 오류·네트워크·시간 초과·형식 오류) 예외를 던진다. 키는 오류 메시지에 넣지 않는다.
 */
export async function requestEmbeddings(
  config: EmbeddingConfig,
  texts: string[],
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (!config.apiKey.trim()) throw new Error("임베딩 API 키가 없습니다.");

  const fetcher = options.fetchImpl ?? fetch;
  const request =
    config.provider === "openai"
      ? buildOpenAiEmbeddingRequest(config, texts)
      : buildGeminiEmbeddingRequest(config, texts);

  const controller = new AbortController();
  const timeout = options.timeoutMs ?? EMBEDDING.timeoutMs;
  const timer = setTimeout(() => controller.abort(), timeout);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);

  try {
    const response = await fetcher(request.url, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const brief = detail.replace(/\s+/g, " ").slice(0, 140);
      throw new Error(
        `임베딩 호출 실패 HTTP ${response.status}${brief ? ` · ${brief}` : ""}`,
      );
    }

    const payload = (await response.json()) as unknown;
    return parseEmbeddings(config.provider, payload, texts.length);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}
