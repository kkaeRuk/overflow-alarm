// VLM(비전 언어 모델) 직접 호출. 이 앱은 GitHub Pages 정적 배포라 서버 라우트가 없어서
// 브라우저에서 제공자 REST API로 바로 요청한다. 그래서 API 키는 서버·git에 두지 않고
// 이 브라우저의 localStorage에만 저장한다(설정 패널에서 입력).
// 키가 없거나 호출이 실패하면 파이프라인은 휴리스틱 결과로 자동 폴백한다.

import { VLM } from "./config";
import { EVIDENCE_BY_STATE } from "./mockSession";
import type { Evidence, Judgement, StateCode } from "./types";
import { clamp } from "./util";

export type VlmProvider = "none" | "openai" | "gemini";

export interface VlmConfig {
  provider: VlmProvider;
  model: string;
  apiKey: string;
}

export interface VlmJudgement {
  state: StateCode;
  risk: number;
  confidence: number;
  captionKo: string;
  captionEn: string;
  evidence: Evidence;
  /**
   * ROI 안에 조리 용기(냄비·프라이팬·주전자·뚝배기)가 보이고 그 안에서 무엇인가를
   * 끓이거나 가열·조리하는 장면인지. false면 화면은 `미탐지`가 되고 5단계 판정을 하지 않는다.
   * 응답에 이 키가 없으면(예전 모델·형식) true로 본다.
   */
  potPresent: boolean;
}

export const EMPTY_VLM: VlmConfig = { provider: "none", model: "", apiKey: "" };

/** 제공자별 기본 모델명(설계서에 적힌 값 그대로). */
export function defaultModel(provider: Exclude<VlmProvider, "none">): string {
  return VLM.defaultModel[provider];
}

/** 지금 설정으로 VLM을 부를 수 있는지. 없으면 null(=휴리스틱만). */
export function toVlmConfig(config: VlmConfig): VlmConfig | null {
  if (config.provider === "none") return null;
  if (!config.apiKey.trim()) return null;
  const model = config.model.trim() || defaultModel(config.provider);
  return { provider: config.provider, model, apiKey: config.apiKey.trim() };
}

const STATE_CODES: StateCode[] = ["S0", "S1", "S2", "S3", "S4"];

export const VLM_PROMPT = [
  "너는 주방 냄비를 보는 비전 분석기다. 이미지는 냄비 영역(ROI)을 잘라 낸 한 장이다.",
  "먼저 이 장면이 '무언가를 끓이거나 조리하는 장면'인지 판단해 pot_present(true/false)에 적는다.",
  // 사용자가 2026-11-30에 덧붙인 기준: 냄비뿐 아니라 프라이팬·주전자·뚝배기까지, 그리고 아직 끓기 전(S0)도 포함한다.
  // 반대로 사람·책상·방·식탁·빈 그릇·일반 배경은 조리 장면이 아니므로 pot_present=false → 미탐지.
  "pot_present=true 기준: ROI 안에 냄비·프라이팬·주전자·뚝배기 같은 조리 용기가 보이고, 그 안(또는 위)에서 물·음식이 끓거나 가열·조리되는 장면. 조리를 시작하기 직전의 화구 위 용기 내부가 보이는 장면도 포함하며, 물이 아직 잔잔해 기포가 없어도(S0) 냄비 안을 비추고 있으면 true다.",
  "pot_present=false 기준: 사람·책상·방·식탁·빈 그릇·설거지대·일반 배경처럼 냄비나 프라이팬으로 무엇을 끓이거나 조리하는 장면이 아닌 모든 경우. 냄비가 화면 밖에 있거나 너무 작아 용기 내부를 볼 수 없을 때도 false다.",
  "pot_present=false이면 state는 \"S0\"로 두고, caption_ko에는 실제로 보이는 것만 적는다(예: \"책상과 키보드가 보이며 냄비가 없습니다.\"). 이 경우에도 JSON 키는 모두 채운다.",
  "다음 다섯 단계 중 하나로 판정한다:",
  "S0 안전(잔잔) / S1 예열(잔기포) / S2 팔팔 끓음 / S3 넘침 위험(거품이 테두리까지) / S4 탄화 위험(물이 졸아 바닥이 드러나 검게 타거나, 크림·우유·소스가 갈색으로 눌어붙어 타거나 연기).",
  "반드시 아래 키만 가진 JSON 하나로만 답한다. 설명 문장이나 코드블록을 붙이지 않는다.",
  '{"pot_present":true|false,"state":"S0~S4","risk":0~100,"confidence":0~1,"caption_ko":"한국어 한 문장","caption_en":"English one sentence","evidence":{"bubbles":{"size":"none|small|large","density":"none|sparse|dense"},"surface":"still|gentle|rolling|rising","foamHeight":"none|low|mid|near_rim","steam":"none|thin|plume","smoke":{"present":true|false,"color":"none|white|gray|blue_gray"},"potBottom":"normal|darkening|blackened","spill":{"present":true|false,"location":"none|rim|outside"}}}',
  "risk는 상태에 맞게 매긴다(S0 0~20, S1 20~45, S2 45~70, S3 85~100, S4 95~100). pot_present=false이면 0으로 둔다.",
  "캡션은 화면에 보이는 것만 근거로 쓴다. 보이지 않는 것은 추측하지 않는다.",
  // 캡션이 곧 임베딩 판정의 입력이므로, 상태를 가르는 단서를 문장에 반드시 담게 한다.
  // (문장에서 '안전하다/위험하다' 같은 판단을 빼야 임베딩이 보이는 것만으로 판정한다.)
  "caption_ko에는 화면에서 확인한 단서를 그대로 적는다: 기포의 크기와 양, 거품 높이, 수증기, 연기 유무와 색, 냄비 바닥 상태(정상/물이 졸아 드러남/검게 탄화), 액면 높이, 테두리로 흘러내림.",
  // 2026-12-02 사용자 지적: 생크림처럼 불투명한 액체가 바닥을 덮으면 금속 바닥이 안 보여 갈변을 놓친다.
  // 캡션이 곧 임베딩 판정의 입력이므로, 액체 표면·가장자리의 색 변화와 눌어붙은 자국을 반드시 말하게 한다.
  "불투명한 액체(크림·우유·소스·국물)가 담긴 장면이면 액체 표면과 냄비 가장자리의 색(흰색/누런색/갈색/검은색)과 눌어붙은 자국이 있는지도 caption_ko에 적는다.",
  // 2026-12-02 사용자 요청: 물이 졸아 수면이 내려가면 냄비 안쪽 벽에 눌어붙은 띠·물때 자국이 드러나는데,
  // 거품이 없어진 잔잔한 액면만 보고 S0로 떨어지는 일이 있었다. 캡션이 곧 임베딩 입력이므로 벽면 단서를 적게 한다.
  // (기준 프레임과 견주는 말은 캡션에 쓰지 않으므로 '지금 보이는 자국'으로만 적는다.)
  "냄비 안쪽 벽면(내벽)을 수면 위쪽까지 살핀다. 수면 위 벽에 젖은 자국, 말라붙은 물때 자국, 눌어붙은 띠(잔여물)가 보이면 그 위치(수면 위쪽·가장자리)와 색을 caption_ko에 적는다.",
  "caption_ko에 '안전하다', '위험하다' 같은 판단이나 상태 이름(S0~S4)을 쓰지 않는다. 보이는 것만 1~2문장으로 쓴다.",
  // 2026-12-01 사용자 지적: "냄비 안에 크림이 부어지고 있습니다"처럼 상태 단서가 빠진 짧은 캡션이
  // 나오면 임베딩이 그 문장만 보고 엉뚱한 단계(탄화 S4)를 고른다. 액체를 붓는 장면에서도 단서를 빠뜨리지 않게 한다.
  "캡션에는 액체의 종류도 밝힌다(물·크림·우유·국물·소스 등). 크림·우유·국물 같은 액체를 붓거나 넣는 장면에서도 기포 유무, 거품·액면 높이, 수증기·연기 유무, 냄비 바닥 상태를 빠뜨리지 않고 적는다.",
  "흰 액체(크림·우유·국물)가 기포 없이 잔잔히 담겨 있거나 천천히 부어지는 중이면 state는 S0(안전)다. 흰색이라는 이유로 거품(S3)으로 보지 않는다. 다만 액체가 졸아 바닥이 드러나거나, 표면·가장자리가 갈색·누런색으로 갈변하며 눌어붙거나 타는 징후가 보이면 S4(탄화)다. 액체를 붓는 동작만으로는 단계를 올리지 않는다.",
  "흰 수증기와 회색·검은 연기를 구분해 적는다. 연기로 보이면 smoke.present를 true로 둔다.",
  "물이 졸아 냄비 바닥이 드러났는지 또는 바닥이 검게 변했는지 반드시 확인해 적는다.",
  // 2026-12-01 사용자 피드백: 바닥에 이미 그을음이 있는 냄비를 비추면 첫 프레임만 보고 곧바로
  // S4("바닥이 검게 탄화되었습니다")로 오탐이 났다. 그래서 조리 시작의 정상 상태(기준 프레임)를
  // 함께 보내고, '기준에 없던 변화'만 탄화로 보게 한다.
  "이미지가 두 장이면 Image 1은 조리 시작 시점의 기준 프레임(아직 정상인 상태), Image 2는 지금 프레임이다. 두 장을 나란히 비교해 판정한다.",
  "Image 1(기준)에 이미 있던 그을음·검은 코팅·무쇠 팬의 검은 색·변색·얼룩은 원래 그런 것이므로 탄화로 보지 않는다. Image 2의 바닥이 Image 1과 비슷하게 어둡다면 potBottom은 normal로 적는다.",
  "S4(탄화 위험)는 Image 1(기준)에 없던 탄화·갈변 징후가 Image 2에 새로 나타났을 때 판정한다. 다음 셋 중 하나에 해당하면 S4다.",
  "(1) 투명한 액체(물)가 졸아 없어졌거나 냄비 바닥이 드러났고, Image 1에 없던 새 검은 변화(탄 자국)나 연기가 나타났다(smoke.present=true).",
  // 2026-12-02 보강: 불투명한 액체는 바닥을 덮어 금속 바닥이 드러나지 않고, 처음엔 검지 않고 갈색으로 갈변한다.
  // 이 경우까지 (1)의 '바닥 드러남 + 새 검은 자국'을 요구하면 진짜 탄화를 계속 S2로 놓친다.
  "(2) 크림·우유·소스·국물처럼 불투명한 액체가 바닥을 덮고 있어 바닥이 드러나지 않아도, Image 1에 없던 갈변·눌어붙음이 표면이나 냄비 가장자리에 뚜렷하면 S4다. 액체 표면·가장자리가 갈색·누런색·검은색으로 변하거나, 눌어붙어 들러붙거나, 탄 자국·갈변 테두리가 생기고 연기가 약하거나 거의 없어도 된다.",
  // 2026-12-02 사용자 요청: 끓던 냄비의 물이 줄면 거품이 먼저 사라져 액면이 잔잔해 보인다. 그때 내벽에 드러난
  // 눌어붙은 띠·물때 자국을 놓치면 진짜 탄화 시작을 S0(안전)로 낮춰 버린다. 그래서 세 번째 S4 경로를 둔다.
  "(3) 수면(액면)이 Image 1보다 낮아졌고, 그만큼 냄비 안쪽 벽면(내벽)에 Image 1에는 없던 젖은 자국·말라붙은 물때·눌어붙은 띠(잔여물)가 새로 드러났다면 S4다. 거품이 줄어 액면이 잔잔해 보여도 S0(안전)로 두지 않는다.",
  "액체·기포가 남아 있고 표면·가장자리에 갈변·눌어붙음도 없고 냄비 안쪽 벽에 눌어붙은 띠나 수면 감소 자국도 없으면 S4가 아니다. 바닥이 기준 프레임과 같은 정도로 어두울 뿐 새로 검어지지 않았고 연기도 없을 때도 S4가 아니다. 그때는 끓는 정도에 맞춰 S0~S3 중 하나로 판정한다.",
  "이미지가 한 장이면 그 한 장만 본다. 그래도 바닥이 처음부터 검은 코팅·무쇠·그을음으로 보이면, 연기나 물이 졸아 드러난 자국이나 불투명 액체의 갈변·눌어붙음이 없는 한 S4로 단정하지 않는다.",
  "pot_present는 Image 2(현재 프레임)만 보고 판단한다. Image 1은 비교용이며, Image 1에 냄비가 있어도 Image 2에 없으면 false다.",
  // 2026-12-01 사용자 지적: 캡션에 "바닥과 기준은 비슷하다"를 적으라고 했더니, 임베딩이 그 "기준과 비슷하다"
  // (변화 없음)를 S0(잔잔)으로 읽어 팔팔 끓는 장면(S2)을 "안전"으로 뒤집었다. 기준 비교는 판정(potBottom·S4)에만
  // 쓰고, 캡션은 지금 화면에 보이는 상태만 적게 한다.
  "caption_ko에는 '기준과 비슷하다', '기준 대비', '기준보다 검어졌다', '변화 없음'처럼 기준 프레임과 견주는 말을 쓰지 않는다. 기준 비교는 potBottom·smoke 판정에만 쓰는 내부 규칙이다.",
  "caption_ko에는 지금 화면에서 보이는 상태만 적는다: 기포의 크기와 양, 액면의 움직임(잔잔·요동), 거품 높이, 수증기·연기 유무와 색, 냄비 바닥이 정상인지 새로 검게 탔는지, 냄비 안쪽 벽의 물때·눌어붙은 띠 자국. 바닥이 처음부터 검은 코팅·무쇠라면 '바닥이 정상이다'로만 적고, 기준과 견주는 말은 쓰지 않는다.",
].join("\n");

/** 두 장을 보낼 때 붙이는 안내 문장(제공자 공통). */
const TWO_IMAGE_INTRO =
  "Image 1은 기준 프레임(조리 시작 정상 상태), Image 2는 현재 프레임입니다. 두 장을 비교해 JSON으로 답해 주세요.";
const SINGLE_IMAGE_INTRO = "이 ROI 크롭을 판정해 JSON으로 답해 주세요.";
const BASELINE_LABEL = "Image 1 — 기준 프레임(조리 시작 정상 상태):";
const CURRENT_LABEL = "Image 2 — 현재 프레임:";

function imageBase64(dataUrl: string): string {
  return dataUrl.includes(",") ? dataUrl.slice(dataUrl.indexOf(",") + 1) : dataUrl;
}

/**
 * OpenAI chat/completions 요청 본문.
 * `baselineDataUrl`을 주면 기준 프레임(Image 1)과 현재 프레임(Image 2)을 함께 보내고,
 * 없으면 지금까지처럼 한 장만 보낸다(하위 호환).
 */
export function buildOpenAiRequest(
  config: VlmConfig,
  dataUrl: string,
  baselineDataUrl?: string | null,
) {
  const baseline = baselineDataUrl?.trim() ? baselineDataUrl : null;
  // 2026-12-02: 현재 프레임(Image 2)은 detail "high"로 보낸다. low(512×512)로 내려 보내면
  // 밝은 크림 표면의 얇은 갈변 자국이나 얇은 연기가 뭉개져 S4를 놓쳤다. 기준 프레임(Image 1)은
  // 변화 비교용이라 low로 둔다(토큰비와 속도를 아끼고, 비교 기준은 큰 해상도가 필요 없다).
  const content = baseline
    ? [
        { type: "text", text: TWO_IMAGE_INTRO },
        { type: "text", text: BASELINE_LABEL },
        { type: "image_url", image_url: { url: baseline, detail: "low" } },
        { type: "text", text: CURRENT_LABEL },
        { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
      ]
    : [
        { type: "text", text: SINGLE_IMAGE_INTRO },
        { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
      ];

  return {
    url: VLM.openaiUrl,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      max_tokens: 400,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: VLM_PROMPT },
        { role: "user", content },
      ],
    }),
  };
}

/** Gemini generateContent 요청 본문. 두 장이면 기준 프레임을 먼저 넣는다. */
export function buildGeminiRequest(
  config: VlmConfig,
  dataUrl: string,
  baselineDataUrl?: string | null,
) {
  const baseline = baselineDataUrl?.trim() ? baselineDataUrl : null;
  const parts: Array<Record<string, unknown>> = [
    { text: VLM_PROMPT },
    { text: baseline ? TWO_IMAGE_INTRO : SINGLE_IMAGE_INTRO },
  ];
  if (baseline) {
    parts.push({ text: BASELINE_LABEL });
    parts.push({ inline_data: { mime_type: "image/jpeg", data: imageBase64(baseline) } });
    parts.push({ text: CURRENT_LABEL });
  }
  parts.push({ inline_data: { mime_type: "image/jpeg", data: imageBase64(dataUrl) } });

  return {
    url: `${VLM.geminiUrl}/${encodeURIComponent(config.model)}:generateContent`,
    headers: {
      "Content-Type": "application/json",
      // 키를 URL 쿼리에 남기지 않도록 헤더로 보낸다.
      "x-goog-api-key": config.apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 400,
        responseMimeType: "application/json",
      },
    }),
  };
}

function stripCodeFence(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

/**
 * VLM이 적은 `pot_present`를 읽는다. 제공자·모델에 따라 boolean/문자열이 섞여 오므로
 * 둘 다 받는다. 값이 없거나 해석할 수 없으면 undefined(부르는 쪽에서 탐지됨으로 본다).
 */
export function parsePotPresent(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 0 ? false : value === 1 ? true : undefined;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["false", "no", "n", "0", "없음", "아니오"].includes(text)) return false;
    if (["true", "yes", "y", "1", "있음", "예"].includes(text)) return true;
  }
  return undefined;
}

/**
 * VLM 응답 텍스트(JSON)를 화면 스키마로 바꾼다.
 * 형식이 어긋나면 예외를 던져 파이프라인이 휴리스틱으로 폴백하게 한다.
 */
export function parseVlmJudgement(text: string): VlmJudgement {
  let raw: unknown;
  try {
    raw = JSON.parse(stripCodeFence(text));
  } catch {
    throw new Error("VLM 응답이 JSON이 아닙니다.");
  }
  if (!raw || typeof raw !== "object") throw new Error("VLM 응답이 비었습니다.");
  const data = raw as Record<string, unknown>;

  // 예전 응답·다른 모델은 pot_present를 빼고 보낼 수 있다. 그때는 조리 장면으로 본다.
  const potPresent = parsePotPresent(data.pot_present ?? data.cooking_target_present) ?? true;

  const stateText = String(data.state ?? data.state_code ?? "").toUpperCase();
  const match = stateText.match(/S[0-4]/);
  // 미탐지일 때는 5단계 판정이 의미 없으므로 상태가 없어도 S0로 둔다(표시는 미탐지).
  if (!match && potPresent) throw new Error("VLM 응답에 S0~S4 상태가 없습니다.");
  const state = (match?.[0] as StateCode | undefined) ?? "S0";

  const riskNumber = Number(data.risk);
  // 냄비가 없으면 위험도는 0(경보 없음). 상태별 기본값으로 되돌리지 않는다.
  const risk = potPresent
    ? Number.isFinite(riskNumber)
      ? Math.round(clamp(riskNumber, 0, 100))
      : null
    : 0;

  const confidenceNumber = Number(data.confidence);
  const confidence = Number.isFinite(confidenceNumber)
    ? clamp(confidenceNumber > 1 ? confidenceNumber / 100 : confidenceNumber, 0.01, 1)
    : 0.6;

  const captionKo =
    typeof data.caption_ko === "string" && data.caption_ko.trim()
      ? data.caption_ko.trim()
      : typeof data.caption === "string" && data.caption.trim()
        ? data.caption.trim()
        : "";
  const captionEn =
    typeof data.caption_en === "string" && data.caption_en.trim() ? data.caption_en.trim() : "";

  if (!captionKo) throw new Error("VLM 응답에 한국어 캡션이 없습니다.");

  // 냄비가 없으면 픽셀 근거 대신 중립 근거(기포·거품·연기 없음)를 둔다.
  const evidence = potPresent ? mergeEvidence(data.evidence, state) : EVIDENCE_BY_STATE.S0;
  return {
    state,
    risk: risk ?? defaultRisk(state),
    confidence,
    captionKo,
    captionEn: captionEn || captionKo,
    evidence,
    potPresent,
  };
}

export function defaultRisk(state: StateCode): number {
  const table: Record<StateCode, number> = { S0: 10, S1: 32, S2: 58, S3: 90, S4: 97 };
  return table[state];
}

function mergeEvidence(value: unknown, state: StateCode): Evidence {
  const base = EVIDENCE_BY_STATE[state];
  if (!value || typeof value !== "object") return base;
  const ev = value as Record<string, unknown>;
  const bubbles =
    ev.bubbles && typeof ev.bubbles === "object" ? (ev.bubbles as Record<string, unknown>) : {};
  const smoke = ev.smoke && typeof ev.smoke === "object" ? (ev.smoke as Record<string, unknown>) : {};
  const spill = ev.spill && typeof ev.spill === "object" ? (ev.spill as Record<string, unknown>) : {};

  return {
    bubbles: {
      size: pick(bubbles.size, ["none", "small", "large"] as const, base.bubbles.size),
      density: pick(
        bubbles.density,
        ["none", "sparse", "dense"] as const,
        base.bubbles.density,
      ),
    },
    surface: pick(ev.surface, ["still", "gentle", "rolling", "rising"] as const, base.surface),
    foamHeight: pick(
      ev.foamHeight,
      ["none", "low", "mid", "near_rim"] as const,
      base.foamHeight,
    ),
    steam: pick(ev.steam, ["none", "thin", "plume"] as const, base.steam),
    smoke: {
      present: typeof smoke.present === "boolean" ? smoke.present : base.smoke.present,
      color: pick(smoke.color, ["none", "white", "gray", "blue_gray"] as const, base.smoke.color),
    },
    potBottom: pick(
      ev.potBottom,
      ["normal", "darkening", "blackened"] as const,
      base.potBottom,
    ),
    spill: {
      present: typeof spill.present === "boolean" ? spill.present : base.spill.present,
      location: pick(spill.location, ["none", "rim", "outside"] as const, base.spill.location),
    },
  };
}

function extractText(provider: Exclude<VlmProvider, "none">, payload: unknown): string {
  const data = payload as Record<string, unknown>;
  if (provider === "openai") {
    const choices = data.choices as Array<Record<string, unknown>> | undefined;
    const message = choices?.[0]?.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => (part && typeof part === "object" ? String((part as Record<string, unknown>).text ?? "") : ""))
        .join("");
    }
    throw new Error("OpenAI 응답에서 문장을 찾지 못했습니다.");
  }

  const candidates = data.candidates as Array<Record<string, unknown>> | undefined;
  const parts = (candidates?.[0]?.content as Record<string, unknown> | undefined)?.parts as
    | Array<Record<string, unknown>>
    | undefined;
  const text = parts?.map((part) => String(part.text ?? "")).join("") ?? "";
  if (text.trim()) return text;
  throw new Error("Gemini 응답에서 문장을 찾지 못했습니다.");
}

/**
 * ROI 크롭 dataUrl을 VLM에 보내 판정을 받는다.
 * 실패하면(키 오류·네트워크·시간 초과·형식 오류) 예외를 던진다 — 부르는 쪽이 휴리스틱으로 폴백한다.
 */
export async function requestVlm(
  config: VlmConfig,
  dataUrl: string,
  options: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    /** 조리 시작의 정상 상태 프레임. 주면 두 장을 함께 보내 '기준에 없던 변화'만 탄화로 본다. */
    baselineDataUrl?: string | null;
  } = {},
): Promise<VlmJudgement> {
  if (config.provider === "none") throw new Error("VLM 제공자가 선택되지 않았습니다.");
  if (!config.apiKey.trim()) throw new Error("VLM API 키가 없습니다.");

  const fetcher = options.fetchImpl ?? fetch;
  const baseline = options.baselineDataUrl?.trim() ? options.baselineDataUrl : null;
  const request =
    config.provider === "openai"
      ? buildOpenAiRequest(config, dataUrl, baseline)
      : buildGeminiRequest(config, dataUrl, baseline);

  const controller = new AbortController();
  const timeout = options.timeoutMs ?? VLM.timeoutMs;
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
      throw new Error(`${config.provider} 호출 실패 HTTP ${response.status}${brief ? ` · ${brief}` : ""}`);
    }

    const payload = (await response.json()) as unknown;
    return parseVlmJudgement(extractText(config.provider, payload));
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

/** localStorage에 저장된 VLM 설정을 읽는다. 없거나 깨졌으면 빈 설정. */
export function loadVlmConfig(storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage): VlmConfig {
  if (!storage) return EMPTY_VLM;
  try {
    const text = storage.getItem(VLM.storageKey);
    if (!text) return EMPTY_VLM;
    const data = JSON.parse(text) as Record<string, unknown>;
    const provider = pick(data.provider, ["none", "openai", "gemini"] as const, "none");
    return {
      provider,
      model: typeof data.model === "string" ? data.model : "",
      apiKey: typeof data.apiKey === "string" ? data.apiKey : "",
    };
  } catch {
    return EMPTY_VLM;
  }
}

/** 설정을 localStorage에 저장한다(키는 여기 말고 어디에도 남기지 않는다). */
export function saveVlmConfig(
  config: VlmConfig,
  storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage,
) {
  if (!storage) return;
  try {
    storage.setItem(VLM.storageKey, JSON.stringify(config));
  } catch {
    // 저장 공간이 막힌 브라우저(사생활 보호 모드)에서는 조용히 넘어간다.
  }
}

/** VLM 판정을 화면 로그 형식으로 바꿀 때 쓰는 얇은 변환. */
export function vlmToJudgement(judgement: VlmJudgement, t: number): Judgement {
  const state = judgement.state;
  const conf = clamp(judgement.confidence, 0, 0.99);
  const probs: Record<StateCode, number> = { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 };
  const potPresent = judgement.potPresent !== false;
  if (!potPresent) {
    // 미탐지: 5단계 판정을 하지 않았으므로 확률·위험도 모두 0.
    return { t, state: "S0", risk: 0, probs, hold: false, potPresent: false };
  }
  probs[state] = conf;
  const rest = (1 - conf) / 4;
  STATE_CODES.forEach((code) => {
    if (code !== state) probs[code] = Number(rest.toFixed(4));
  });
  const others = STATE_CODES.filter((code) => code !== state).reduce((sum, code) => sum + probs[code], 0);
  probs[state] = Number((1 - others).toFixed(4));
  return { t, state, risk: judgement.risk, probs, hold: false, potPresent: true };
}
