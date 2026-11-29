// 이 파일의 타입은 설계서 §3.5(캡셔닝 스키마)와 §3.3(판정)를 그대로 옮긴 것이다.
// 필드를 늘리거나 이름을 바꿀 때는 설계서와 앱이 함께 움직여야 하므로 주석을 남긴다.

// S4는 2026-11-28 사용자 요청으로 추가한 '물이 졸아 냄비가 타는(건조·탄화·연기)' 단계다.
// 단계가 늘어나면 STATES·PROTOTYPES·PROBS 등 Record<StateCode, …>를 모두 함께 고쳐야 한다.
export type StateCode = "S0" | "S1" | "S2" | "S3" | "S4";
export type StateHint = StateCode | "UNKNOWN";
/**
 * 상단 모드 탭. `receive`는 분석 화면이 아니라 다른 폰에서 보낸 원격 알림을 받는
 * 수신 화면이다(2026-11-29 추가).
 */
export type Mode = "mock" | "sample" | "file" | "webcam" | "receive";

/**
 * 실시간 판정을 만든 경로. 화면과 로그에 그대로 밝힌다.
 * - `vlm+embedding`: VLM 캡션 + 의미 임베딩 유사도 판정(설정에 키가 있을 때)
 * - `vlm`: 임베딩 없이 VLM의 state_hint만 사용(임베딩 호출이 실패한 경우)
 * - `heuristic`: 키가 없거나 VLM 호출이 실패해 브라우저 안 규칙으로 폴백
 */
export type LiveSource = "heuristic" | "vlm" | "vlm+embedding";

/** 캡션의 근거 필드. 임베딩이 버리는 정보를 여기서 메운다(설계서 §3.5). */
export interface Evidence {
  bubbles: {
    size: "none" | "small" | "large";
    density: "none" | "sparse" | "dense";
  };
  surface: "still" | "gentle" | "rolling" | "rising";
  foamHeight: "none" | "low" | "mid" | "near_rim";
  steam: "none" | "thin" | "plume";
  smoke: {
    present: boolean;
    color: "none" | "white" | "gray" | "blue_gray";
  };
  potBottom: "normal" | "darkening" | "blackened";
  spill: {
    present: boolean;
    location: "none" | "rim" | "outside";
  };
}

/** VLM 캡셔닝 1건. t는 세션 경과 초. */
export interface Caption {
  t: number;
  stateHint: StateHint;
  evidence: Evidence;
  captionEn: string;
  captionKo: string;
  confidence: number;
}

/** 판정 1건. probs는 S0~S4 확률 분포(합 1). */
export interface Judgement {
  t: number;
  state: StateCode;
  risk: number;
  probs: Record<StateCode, number>;
  /** VLM 힌트와 임베딩 판정이 달라 '판정 보류'인 순간 */
  hold: boolean;
  /** 임베딩 판정일 때만: 5개 상태별 코사인 유사도 */
  similarities?: Record<StateCode, number>;
  /** 임베딩 판정일 때: VLM이 말한 상태 힌트 */
  hint?: StateCode;
  /** 임베딩 판정일 때: 확률 최상위 상태(판정 보류면 state와 다를 수 있다) */
  embeddingTop?: StateCode;
}

/** 위험도 타임라인 한 점(초, 0~100). */
export interface RiskPoint {
  t: number;
  risk: number;
}

/** 화면·내보내기에 남기는 한 줄. 캡션 + 판정 + 지연을 함께 보관한다. */
export interface SessionLog {
  id: string;
  t: number;
  state: StateCode;
  stateHint: StateHint;
  risk: number;
  probs: Record<StateCode, number>;
  confidence: number;
  captionKo: string;
  captionEn: string;
  evidence: Evidence;
  hold: boolean;
  captionLatencyMs: number | null;
  source: "mock" | "live";
  /** 실시간(live) 로그에서만 채운다. 어느 분석기가 이 줄을 만들었는지 화면에 밝힌다. */
  analyzer?: LiveSource;
  /** 임베딩 판정일 때: 5개 상태별 코사인 유사도(근거 펼침에 그대로 보여 준다) */
  similarities?: Record<StateCode, number>;
  /** 임베딩 판정일 때: 확률 최상위 상태(판정 보류면 state와 다를 수 있다) */
  embeddingTop?: StateCode;
  /**
   * 판정을 이끈 근거 한 줄(실시간 로그에서만). 캡션에는 수치를 넣지 않으므로
   * 픽셀 비율 같은 계산값은 이 줄에 남기고 근거를 펼칠 때 보여 준다.
   */
  basis?: string;
}

/** ROI는 정규화 좌표(0~1). 해상도가 바뀌어도 그대로 쓸 수 있게 하기 위함. */
export interface RoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 원격 알림(공기계 → 다른 폰) 설정. 브라우저 localStorage에만 둔다.
 * - level `all`: 판정 단계가 바뀔 때마다
 * - level `high`: 주의·위험(S2 이상)으로 바뀔 때만
 */
export type RemoteLevel = "all" | "high";

export interface RemoteSettings {
  enabled: boolean;
  room: string;
  level: RemoteLevel;
}

/** 마지막 원격 알림 전송 결과(설정 패널·화면 상단 바가 함께 보여 준다). */
export interface RemoteSendStatus {
  kind: "idle" | "sending" | "ok" | "error";
  at: number | null;
  message: string | null;
}

/** 설정 패널에서만 바뀌는 값. 기본값은 config.ts에 있다. */
export interface Settings {
  caution: number;
  danger: number;
  analysisFps: number;
  chartWindowSec: number;
}
