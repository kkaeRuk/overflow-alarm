// 원격 알림(공기계 → 다른 폰)의 순수 로직만 모은 파일.
//   - 방 코드 만들기·검증, 수신 링크, localStorage 설정
//   - 직전 전송 단계와 지금 단계를 비교해 보낼지 판단(중복 방지·S2 이상 필터)
//   - ntfy 메시지 본문 형식(읽기 쉬운 한국어) 만들기 / 받은 메시지 파싱
// 실제 네트워크 호출은 `src/lib/adapters/remoteAlert.ts`(ntfy 구현 + 테스트용 mock)에 있다.
// 화면은 이 파일의 함수만 쓰고, 브라우저 전역(localStorage·crypto)은 항상 가드한다.

import { MODE_LABELS, REMOTE, STATES } from "./config";
import type {
  Mode,
  RemoteLevel,
  RemoteSettings,
  RemoteSendStatus,
  StateCode,
} from "./types";

export const DEFAULT_REMOTE: RemoteSettings = { enabled: false, room: "", level: "all" };

export const IDLE_REMOTE_STATUS: RemoteSendStatus = { kind: "idle", at: null, message: null };

/**
 * 보낸 화면의 판정 출처(분석 경로). 수신 탭이 이 값을 배지로 보여 준다.
 * 2026-12-01 추가: 수신하는 쪽에서도 "이 판정이 VLM+임베딩인지, 휴리스틱 폴백인지" 를 알 수 있게 했다.
 * 모의 데이터는 판정 출처 대신 모드(`모의`)로 이미 밝히므로 이 값에 넣지 않는다.
 */
export type AlertJudgeSource = "vlm+embedding" | "vlm" | "heuristic";

export const JUDGE_SOURCE_LABELS: Record<AlertJudgeSource, string> = {
  "vlm+embedding": "VLM + 임베딩",
  vlm: "VLM",
  heuristic: "휴리스틱",
};

const JUDGE_SOURCE_BY_LABEL = new Map<string, AlertJudgeSource>(
  (Object.keys(JUDGE_SOURCE_LABELS) as AlertJudgeSource[]).map((code) => [
    JUDGE_SOURCE_LABELS[code],
    code,
  ]),
);

/** 판정 출처 배지 문구. 값이 없으면(옛 송신기) `-`. */
export function judgeSourceLabel(source: AlertJudgeSource | null | undefined): string {
  return source ? JUDGE_SOURCE_LABELS[source] : "-";
}

/** 수신 화면이 보여 주는 한 건. ntfy 봉투(id·시각)와 우리 본문을 합친 것이다. */
export interface ReceivedAlert {
  id: string;
  kind: "alert" | "test";
  /** 우리 형식이 아니면 null(그래도 본문은 그대로 보여 준다). */
  state: StateCode | null;
  labelKo: string;
  risk: number | null;
  captionKo: string;
  /** 보낸 화면의 모드 이름(모의·샘플·파일·웹캠). 모르면 null. */
  source: string | null;
  /** 보낸 화면의 판정 출처(VLM + 임베딩·VLM·휴리스틱). 옛 형식·테스트 메시지면 null. */
  judgeSource: AlertJudgeSource | null;
  /**
   * 단계가 바뀐 순간의 캡처 썸네일(data URL). 보낸 화면이 이미지를 못 만들었거나 옛 형식이면 null.
   * ntfy 본문 한도(4KB) 때문에 작은 썸네일만 실린다(src/lib/alertImage.ts).
   */
  imageUrl: string | null;
  /** ntfy 서버가 찍은 시각(ms). 없으면 받은 시각. */
  sentAt: number;
  receivedAt: number;
}

/** ntfy SSE/JSON 이벤트의 필드 중 우리가 쓰는 것만. */
export interface NtfyMessage {
  id?: string;
  time?: number;
  message?: string;
  title?: string;
}

// ---------------------------------------------------------------------------
// 방 코드
// ---------------------------------------------------------------------------

/**
 * 방 코드를 ntfy 토픽으로 쓸 수 있는 형태로 다듬는다.
 * 공백은 `-`로, 대문자는 소문자로(토픽은 대소문자를 구분하므로 한쪽으로 모은다),
 * 허용 문자([a-z0-9_-]) 밖의 글자는 지운다.
 */
export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, REMOTE.maxRoomLength);
}

/** 방 코드로 쓸 수 있는지. 짧으면 다른 방과 겹치기 쉬워 3자 이상으로 본다. */
export function isValidRoomCode(code: string): boolean {
  return code.length >= 3 && code.length <= REMOTE.maxRoomLength && /^[a-z0-9_-]+$/.test(code);
}

function randomIndices(count: number, mod: number): number[] {
  const cryptoApi =
    typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const buffer = new Uint8Array(count);
    cryptoApi.getRandomValues(buffer);
    return Array.from(buffer, (value) => value % mod);
  }
  return Array.from({ length: count }, () => Math.floor(Math.random() * mod));
}

/** `pot-alarm-a3k9x2` 같은 새 방 코드. 같은 코드가 겹치지 않도록 6글자를 뽑는다. */
export function generateRoomCode(indices: number[] = randomIndices(REMOTE.roomCodeLength, REMOTE.roomAlphabet.length)): string {
  const alphabet = REMOTE.roomAlphabet;
  const body = indices.map((index) => alphabet[index % alphabet.length]).join("");
  return `${REMOTE.roomPrefix}${body}`;
}

/**
 * 수신 링크. 배포 주소(REMOTE.appUrl)가 기본이고, 개발 중에는 지금 열려 있는 주소를 쓴다.
 * `?receive=<방 코드>`가 있으면 앱이 수신 탭을 자동으로 연다.
 */
export function remoteReceiveUrl(room: string, baseUrl: string = REMOTE.appUrl): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}?receive=${encodeURIComponent(room)}`;
}

/** 지금 열려 있는 페이지 주소(개발·배포 어디서든 복사한 링크가 그 자리에서 열리게). */
export function currentAppUrl(): string {
  if (typeof window === "undefined") return REMOTE.appUrl;
  return `${window.location.origin}${window.location.pathname}`;
}

// ---------------------------------------------------------------------------
// 설정(localStorage)
// ---------------------------------------------------------------------------

export function loadRemoteSettings(): RemoteSettings {
  if (typeof window === "undefined") return DEFAULT_REMOTE;
  try {
    const raw = window.localStorage.getItem(REMOTE.storageKey);
    if (!raw) return DEFAULT_REMOTE;
    const parsed = JSON.parse(raw) as Partial<RemoteSettings>;
    return {
      enabled: parsed.enabled === true,
      room: typeof parsed.room === "string" ? normalizeRoomCode(parsed.room) : "",
      level: parsed.level === "high" ? "high" : "all",
    };
  } catch {
    return DEFAULT_REMOTE;
  }
}

export function saveRemoteSettings(settings: RemoteSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REMOTE.storageKey, JSON.stringify(settings));
  } catch {
    // 저장 공간이 막힌 브라우저(사생활 보호 모드 등)에서도 화면은 계속 동작해야 한다.
  }
}

// ---------------------------------------------------------------------------
// 보낼지 판단
// ---------------------------------------------------------------------------

export function isHighState(state: StateCode): boolean {
  return REMOTE.highStates.includes(state);
}

/**
 * 직전에 보낸 단계와 지금 단계를 비교한다.
 * - 같은 단계면 보내지 않는다(같은 판정이 1초마다 반복돼도 알림은 한 번).
 * - `high` 기준이면 S2 미만은 보내지 않는다.
 * - 직전 전송 기록이 없으면(세션 시작·리셋) 지금 단계가 기준을 넘을 때 보낸다.
 */
export function shouldSendAlert(
  previous: StateCode | null,
  current: StateCode | null,
  level: RemoteLevel,
): boolean {
  if (!current) return false;
  if (previous === current) return false;
  if (level === "high" && !isHighState(current)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 본문 형식 / 파싱
// ---------------------------------------------------------------------------

/** 24시간제 "20:31:05". 보낸 폰의 현지 시각이다. */
export function formatClockOfDay(ms: number): string {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function modeLabel(mode: Mode | string): string {
  return MODE_LABELS.find((item) => item.id === mode)?.label ?? String(mode);
}

/**
 * 단계 변경 알림 본문. ntfy 앱 푸시에 그대로 보이는 문장이라 읽기 쉬운 한국어로 쓴다.
 *
 *   [S3] 넘침 위험 · 위험도 92 · 20:31:05 · 파일 · 판정 VLM + 임베딩
 *   흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다.
 *
 * 첫 줄의 `·` 구분을 수신 탭이 다시 읽어 배지·위험도·시각·모드·판정 출처를 채운다(parseAlertMessage).
 * `판정 …` 토큰은 2026-12-01에 더한 값이라, 옛 송신기가 보낸 본문에는 없고 옛 수신기는 그냥 모르는
 * 토큰으로 지나간다(양쪽 모두 하위 호환).
 */
export function buildAlertMessage(input: {
  state: StateCode;
  risk: number;
  captionKo: string;
  sentAt: number;
  mode: Mode;
  /** 보낸 화면의 판정 출처. 모의 데이터이거나 아직 판정 경로가 없으면 생략한다. */
  judgeSource?: AlertJudgeSource | null;
  /**
   * 단계가 바뀐 순간의 캡처 썸네일(data URL). 본문 **마지막 줄**에 `img:data:image/...`로 붙는다.
   * 붙이면 본문이 길어지므로, 보내는 쪽이 ntfy 한도(4KB) 안 크기로 줄여 넘긴다(src/lib/alertImage.ts).
   */
  imageDataUrl?: string | null;
}): string {
  const head = [
    `[${input.state}] ${STATES[input.state].labelKo}`,
    `위험도 ${Math.round(input.risk)}`,
    formatClockOfDay(input.sentAt),
    modeLabel(input.mode),
    ...(input.judgeSource ? [`판정 ${JUDGE_SOURCE_LABELS[input.judgeSource]}`] : []),
  ].join(" · ");
  const caption = input.captionKo.trim();
  const body = caption ? `${head}\n${caption}` : head;
  const image = input.imageDataUrl?.startsWith("data:image/") ? input.imageDataUrl : null;
  return image ? `${body}\n${REMOTE.image.linePrefix}${image}` : body;
}

/** 설정 패널의 `테스트 알림 보내기`가 보내는 한 건. */
export function buildTestMessage(sentAt: number): string {
  return `[TEST] 원격 알림 테스트 · ${formatClockOfDay(
    sentAt,
  )}\n테스트 알림이 도착했습니다. 이 메시지가 수신 탭에 보이면 연결이 정상입니다.`;
}

/**
 * 캡처 썸네일 한 줄인지(본문 마지막 줄 `img:data:image/...`).
 * 우리 형식이 아닌 줄이 우연히 `img:`로 시작해도 data URL이 아니면 통과시킨다.
 */
export function isAlertImageLine(line: string): boolean {
  return line.trimStart().startsWith(`${REMOTE.image.linePrefix}data:image/`);
}

/** 이미지 줄에서 data URL만 꺼낸다. 형식이 아니면 null. */
export function parseAlertImageLine(line: string): string | null {
  if (!isAlertImageLine(line)) return null;
  const url = line.trimStart().slice(REMOTE.image.linePrefix.length).trim();
  return url.startsWith("data:image/") ? url : null;
}

/** 본문 한 줄을 `·`로 나눠 우리 형식인지 본다. */
export function parseAlertMessage(
  text: string,
  meta: { id?: string; time?: number; receivedAt?: number } = {},
): ReceivedAlert | null {
  const body = text.trim();
  if (!body) return null;

  const receivedAt = meta.receivedAt ?? Date.now();
  const sentAt = typeof meta.time === "number" && Number.isFinite(meta.time) ? meta.time * 1000 : receivedAt;
  const id = meta.id ?? `local-${receivedAt}`;

  const [firstLine, ...rest] = body.split("\n");
  // 캡처 썸네일 줄은 캡션에서 빼고 imageUrl로 따로 담는다(옛 형식에는 그런 줄이 없다).
  const imageLine = rest.find(isAlertImageLine);
  const imageUrl = imageLine ? parseAlertImageLine(imageLine) : null;
  const captionKo = rest
    .filter((line) => !isAlertImageLine(line))
    .join(" ")
    .trim();
  const head = /^\[(TEST|S[0-4])\]\s*(.*)$/.exec(firstLine.trim());

  if (!head) {
    // 우리 형식이 아닌 메시지도 방을 확인할 수 있게 본문 그대로 보여 준다.
    return {
      id,
      kind: "alert",
      state: null,
      labelKo: "메시지",
      risk: null,
      captionKo: body,
      source: null,
      judgeSource: null,
      imageUrl,
      sentAt,
      receivedAt,
    };
  }

  const parts = head[2].split(" · ").map((part) => part.trim()).filter(Boolean);
  if (head[1] === "TEST") {
    return {
      id,
      kind: "test",
      state: null,
      labelKo: "테스트",
      risk: null,
      captionKo: captionKo || "테스트 알림",
      source: null,
      judgeSource: null,
      imageUrl,
      sentAt,
      receivedAt,
    };
  }

  const state = head[1] as StateCode;
  let risk: number | null = null;
  let source: string | null = null;
  let judgeSource: AlertJudgeSource | null = null;
  for (const part of parts.slice(1)) {
    const riskMatch = /^위험도\s*(\d+)$/.exec(part);
    if (riskMatch) {
      risk = Number(riskMatch[1]);
      continue;
    }
    if (/^\d{2}:\d{2}:\d{2}$/.test(part)) continue; // 시각은 ntfy 시각을 우선 쓴다
    // 판정 출처는 모드와 헷갈리지 않게 `판정` 접두어로 구분한다(모르는 문구는 무시).
    const judgeMatch = /^판정\s*(.+)$/.exec(part);
    if (judgeMatch) {
      judgeSource = JUDGE_SOURCE_BY_LABEL.get(judgeMatch[1].trim()) ?? null;
      continue;
    }
    if (!source) source = part;
  }

  return {
    id,
    kind: "alert",
    state,
    labelKo: STATES[state].labelKo,
    risk,
    captionKo,
    source,
    judgeSource,
    imageUrl,
    sentAt,
    receivedAt,
  };
}

/** ntfy 이벤트 JSON 한 건 → 수신 기록. 본문이 비어 있으면 null. */
export function parseNtfyMessage(event: NtfyMessage, receivedAt = Date.now()): ReceivedAlert | null {
  if (!event.message) return null;
  return parseAlertMessage(event.message, {
    id: event.id,
    time: event.time,
    receivedAt,
  });
}

// ---------------------------------------------------------------------------
// 작은 도구
// ---------------------------------------------------------------------------

/** 클립보드 복사. 브라우저가 막으면 false를 돌려주고 화면이 링크를 그대로 보여 준다. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
