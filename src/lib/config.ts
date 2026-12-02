// 모든 임계값·프로토타입 문장·샘플 목록·ROI 기본값은 이 파일에서만 온다.
// 컴포넌트에 숫자를 직접 쓰지 않는다(설계서 §4.2 규칙 6).

import type { Evidence, Mode, RoiRect, Settings, StateCode } from "./types";

export const APP = {
  title: "Stock Overflow",
  subtitle: "실시간 냄비 상태 알리미",
  stage: "3단계",
  stageNote:
    "웹캠·파일·샘플(실시간 분석)은 설정한 분석 주기(기본 3초)마다 ROI를 분석합니다. 설정에 VLM 키를 넣으면 같은 주기로 VLM 캡션 + 의미 임베딩 유사도로 판정하고, 키가 없을 때만 오프라인 휴리스틱으로 폴백합니다. 모의 세션과 샘플의 타임라인 데모는 모의 데이터입니다.",
  mockBadge: "모의 데이터",
  liveNote:
    "ROI를 설정한 분석 주기(기본 3초)마다 분석합니다. 설정에 VLM 키를 넣으면 같은 주기로 캡션을 받아 그 문장을 의미 임베딩으로 5개 상태 프로토타입과 비교해 판정합니다(판정 출처 · VLM + 임베딩). 키가 없거나 호출이 실패할 때만 브라우저 안 휴리스틱으로 폴백합니다. 정확도·지연은 아직 측정하지 않았습니다.",
} as const;

export const DEFAULT_SETTINGS: Settings = {
  caution: 60, // 주의 기준선
  danger: 85, // 위험 기준선
  analysisIntervalSec: 3, // 분석 주기(초). 3초마다 ROI 한 장을 분석한다
  chartWindowSec: 60, // 위험도 차트 표시 구간
};

export const SETTINGS_BOUNDS = {
  caution: { min: 10, max: 95 },
  danger: { min: 15, max: 99 },
  analysisIntervalSec: { min: 1, max: 15 },
  chartWindowSec: { min: 15, max: 180 },
} as const;

/**
 * ROI 크롭 미리보기용 프레임 샘플링(fps). 분석 주기와 별개로 화면 미리보기만 자주 갱신한다.
 * 분석(휴리스틱·VLM)은 설정한 분석 주기(DEFAULT_SETTINGS.analysisIntervalSec)마다 돈다.
 */
export const FRAME_SAMPLE = { fps: 5 } as const;

/** 판정 규칙 초기값(설계서 §3.3). 3단계에서 risk.ts가 이 값을 읽는다. */
export const HYSTERESIS_SEC = { enter: 1.5, exit: 3 } as const;
/**
 * softmax 온도. 설계서 §3.3의 초기값은 0.05였지만, 실제 캡션·프로토타입 문장 임베딩의
 * 코사인 유사도가 좁은 구간(대략 0.2~0.8)에 몰려 0.05에서는 거의 one-hot이 된다. 0.07로
 * 조금 늘려 5단계 확률이 화면에서 읽히게 했다(성능 수치가 아니라 표시 해상도 설정값).
 */
export const SOFTMAX_TAU = 0.07;
export const PROB_SMOOTHING_WINDOW = 3;
export const MOTION_GATE_LOW = 6;

/**
 * 오프라인 휴리스틱(liveAnalyzer)의 임계값. 모두 "ROI 크롭 한 장"에서 바로 계산하는
 * 값이고, 2026-11-29에 public/samples의 실제 클립에서 1초 간격 프레임을 뽑아
 * 같은 식으로 재어 본 값에 맞춰 정했다(성능 지표가 아니라 동작 범위를 정하는 값).
 * - motion: 직전 분석 프레임(1초 전)과의 평균 밝기 차이 / 255
 * - bright: 밝기 205 이상(흰 거품·김·반사) 픽셀 비율
 * - dark: 밝기 55 이하(탄 자리·그늘) 픽셀 비율
 */
export const HEURISTIC = {
  /** 분석 주기(ms)의 기본값. 이 주기마다 ROI 한 장을 본다(설정에서 1~15초로 바꿀 수 있다). */
  tickMs: 3000,
  brightLum: 205,
  darkLum: 55,
  /** 지표 EMA(깜빡임 완화) 계수 */
  emaAlpha: 0.5,
  /** 이보다 어두우면 요리 판정 대신 카메라 확인 안내 */
  nearBlackLum: 6,
  motionStill: 0.006,
  motionBoil: 0.02,
  /** 거품이 아주 많은 상태(넘침 위험)의 밝은 픽셀 비율 */
  foamHigh: 0.25,
  /** 거품이 올라오는 중으로 보는 밝기 증가폭(1초) */
  foamRiseTrend: 0.06,
  foamVisible: 0.06,
  /** 탄화 판정: 어두운 비율 / 밝은 비율 상한 / 움직임 상한 */
  charDark: 0.45,
  charBrightMax: 0.08,
  charMotionMax: 0.03,
  /** 탄화로 보려면 그 전에 물·거품이 보였어야 한다(어두운 화면 오탐 방지) */
  peakBrightMin: 0.1,
  /** 탄화 판정에 쓰는 최근 밝기 최고값의 감쇠 계수(1초마다) */
  peakBrightDecay: 0.98,
  /** 휴리스틱 신뢰도는 규칙 기반 추정이라 0.85를 넘기지 않는다 */
  confidenceCap: 0.85,
} as const;

/** 휴리스틱이 상태별로 매기는 위험도 기본값(0~100). 3단계 판정표의 범위 안에서 고른 값. */
export const HEURISTIC_RISK: Record<StateCode, number> = {
  S0: 12,
  S1: 34,
  S2: 58,
  S3: 88,
  S4: 96,
};

/** 휴리스틱 상태별 기본 신뢰도(규칙이 얼마나 확실한지에 대한 주관값). */
export const HEURISTIC_CONFIDENCE: Record<StateCode, number> = {
  S0: 0.55,
  S1: 0.55,
  S2: 0.65,
  S3: 0.6,
  S4: 0.62,
};

/** VLM 제공자·기본 모델·호출 주기. 키는 브라우저 localStorage에만 둔다(정적 배포). */
export const VLM = {
  providers: [
    { id: "none", label: "없음(휴리스틱만)" },
    { id: "openai", label: "OpenAI" },
    { id: "gemini", label: "Gemini" },
  ],
  defaultModel: { openai: "gpt-4o-mini", gemini: "gemini-2.0-flash" } as const,
  /** VLM 호출 최소 간격(ms). 분석 주기와 같게 두어 분석할 때마다 한 번 부른다. */
  minIntervalMs: 3000,
  /** 한 번의 호출 제한 시간(ms) */
  timeoutMs: 8000,
  /** VLM 입력 ROI 크롭 장변(px). frame.ts의 roiLongSide와 같은 값 */
  maxCropLongSide: 512,
  storageKey: "overflow-alarm:vlm",
  openaiUrl: "https://api.openai.com/v1/chat/completions",
  geminiUrl: "https://generativelanguage.googleapis.com/v1beta/models",
} as const;

/**
 * 의미 임베딩 설정(설계서 §3.4 (D)). VLM과 같은 제공자·같은 키를 쓴다.
 * 캡션 문장을 임베딩해 5개 상태 프로토타입 문장과 코사인 유사도로 비교하고,
 * softmax(sim / τ)로 확률 분포를 만든다.
 */
export const EMBEDDING = {
  models: { openai: "text-embedding-3-small", gemini: "text-embedding-004" } as const,
  openaiUrl: "https://api.openai.com/v1/embeddings",
  geminiUrl: "https://generativelanguage.googleapis.com/v1beta/models",
  /** 한 번의 호출 제한 시간(ms) */
  timeoutMs: 8000,
  /**
   * 판정 보류(VLM state_hint ≠ 임베딩 최상위)일 때 적용하는 위험도 상한(설계서 §3.6).
   * 단, 두 후보 중 하나라도 S3·S4면 상한을 적용하지 않는다(위험을 낮춰 보이지 않기 위해).
   */
  holdRiskCap: 79,
} as const;

/**
 * 상태별 위험도 가중치. risk = 100 × Σ(weight_k × prob_k).
 * 설계서 §3.3의 `risk_base = 100 × (1.00·p3 + 0.45·p2 + 0.10·p1)`을 5단계로 늘린 값이다.
 */
export const EMBEDDING_RISK_WEIGHTS: Record<StateCode, number> = {
  S0: 0.1,
  S1: 0.3,
  S2: 0.6,
  S3: 0.95,
  S4: 1,
};

/**
 * 모의·샘플·파일 모드의 재생 컨트롤(탐색 바·건너뛰기·배속).
 * 모의 세션은 1초 단위 각본이라 탐색 바 간격도 1초로 둔다.
 */
export const PLAYBACK = {
  /** 배속 버튼에 보이는 값(느린 0.5x부터 2x까지). */
  speeds: [0.5, 1, 1.5, 2] as const,
  /**
   * 모의·파일 모드의 기본 배속. 예전과 같이 1x로 둔다.
   * (배속은 저장하지 않고 모드를 열 때마다 이 값에서 시작한다.)
   */
  defaultSpeed: 1,
  /**
   * 샘플 모드에서 실시간 분석(`sampleLive`)을 켤 때의 시작 배속.
   * 샘플 클립이 5.5·10·12.4초로 짧아 1x에서는 3초 주기 VLM 응답이 한두 번밖에 쌓이지 않는다.
   * 0.5x로 시작하면 같은 클립에서 판정이 두 배로 쌓이고, 사용자가 배속 버튼으로 언제든 바꿀 수 있다.
   */
  sampleLiveSpeed: 0.5,
  /** 건너뛰기 버튼 한 번의 이동 시간(초) */
  skipSec: 5,
  /** 샘플·파일 탐색 바의 최소 간격(초) */
  seekStepSec: 0.1,
  /** 모의 탐색 바의 최소 간격(초). 모의 각본이 1초마다 한 줄이라 1초다. */
  mockSeekStepSec: 1,
} as const;

/**
 * 원격 알림(공기계 → 다른 폰). 서버 없이 기기 사이를 잇는 무료 공개 pub/sub 릴레이
 * `ntfy.sh`를 쓴다. 방 코드가 곧 토픽 이름이고, 아는 사람은 누구나 구독할 수 있으므로
 * 화면·문서에서 "방 코드는 비밀번호와 같다"고 밝힌다. 보내는 것은 단계·위험도·판정 출처·캡션
 * 문장이고, 단계가 바뀔 때만 그 순간 화면의 작은 캡처(240px 썸네일, 2~3KB)를 함께 보낸다.
 * 영상은 보내지 않는다.
 *
 * ntfy.sh 제한(공개 서버 기본값): 메시지 1건 4KB, 하루 250건, 방문자당 동시 요청 60건.
 * 한 세션에서 단계가 바뀔 때만 보내므로(45초 모의 세션 = 5건 안팎) 데모에는 넉넉하다.
 */
export const REMOTE = {
  baseUrl: "https://ntfy.sh",
  storageKey: "overflow-alarm:remote",
  /** 방 코드 접두어. 새 코드는 `pot-alarm-a3k9x2`처럼 만든다. */
  roomPrefix: "pot-alarm-",
  roomCodeLength: 6,
  /** 방 코드에 쓸 수 있는 글자(ntfy 토픽 허용 문자와 같다). 헷갈리는 0/1/l/o는 뺐다. */
  roomAlphabet: "23456789abcdefghjkmnpqrstuvwxyz",
  maxRoomLength: 64,
  /** 배포 주소. 수신 링크는 `?receive=<방 코드>`를 붙여 만든다. */
  appUrl: "https://kkaeruk.github.io/overflow-alarm/",
  /** `high` 기준에서 원격 알림을 보내는 단계(주의 이상). */
  highStates: ["S2", "S3", "S4"] as StateCode[],
  /** 수신 화면에서 경고음을 울리는 단계. */
  beepStates: ["S2", "S3", "S4"] as StateCode[],
  /** 수신 로그에 남기는 최대 건수. */
  maxLog: 30,
  /** ntfy 게시(POST)와 구독(SSE) 요청 제한 시간(ms). */
  sendTimeoutMs: 8000,
  /**
   * 단계가 바뀔 때 함께 보내는 캡처 썸네일.
   * ntfy.sh는 text/plain 본문이 4KB(4096B)를 넘으면 글자를 버리고 **파일 첨부**로 바꾼다
   * (2026-12-01 실제 curl로 확인: 2317B는 그대로 메시지, 4317B는 `You received a file: attachment.txt`).
   * 그래서 본문 전체를 이 바이트 수 아래로 유지하고, 넘치면 썸네일을 더 줄인다.
   */
  image: {
    maxBodyBytes: 3900,
    /** 썸네일 가로(px) 후보. 이 순서로 줄여 가며 본문에 맞는 크기를 찾는다. */
    widths: [240, 200, 160, 120, 96],
    /** JPEG 품질 후보(높은 것부터). */
    qualities: [0.55, 0.45, 0.35, 0.25, 0.18],
    /** 인코딩 형식 후보. WebP를 지원하는 브라우저에서는 같은 화질에 파일이 작다(미지원이면 PNG로 나와 길이 검사에서 걸러진다). */
    formats: ["image/webp", "image/jpeg"],
    /** 본문에서 이미지 줄을 구분하는 접두어(본문 마지막 줄). */
    linePrefix: "img:",
    /** 수신 화면 썸네일 크기(px). */
    displayWidth: 240,
  },
} as const;

/**
 * 상태 변경 한국어 음성 안내(browser `speechSynthesis`).
 * 문구·간격은 모두 이곳에서만 온다(컴포넌트에 문장을 흩어 두지 않는다).
 * S0·미탐지는 기본 무음이다 — 1초마다 같은 상태를 읽으면 수다가 되기 때문이다.
 */
export const SPEECH_LINES = {
  S1: "예열 중입니다. 잔기포가 올라오고 있어요.",
  S2: "팔팔 끓고 있습니다.",
  S3: "넘침 위험! 불을 줄여 주세요.",
  S4: "탄화 위험! 지금 불을 끄고 환기해 주세요.",
} as const;

export const SPEECH = {
  lang: "ko-KR",
  rate: 1,
  pitch: 1,
  volume: 1,
  /** 단계별 문구. S0(안전)은 문구가 없다(아래 recoveredLine만 조건부로 쓴다). */
  lines: SPEECH_LINES,
  /**
   * 미리 만들어 둔 안내 음성(mp3, `public/audio/`). 브라우저 내장 TTS 대신 이 파일을 재생한다.
   * `scripts/generate-speech.sh`로 다시 만들 수 있고, 파일이 없거나 재생이 거부되면
   * 브라우저 음성 합성으로 넘어간다.
   */
  audio: {
    lines: {
      S1: "/audio/s1.mp3",
      S2: "/audio/s2.mp3",
      S3: "/audio/s3.mp3",
      S4: "/audio/s4.mp3",
    },
    recovered: "/audio/recovered.mp3",
    enabled: "/audio/enabled.mp3",
    test: "/audio/test.mp3",
  },
  /** 위험 단계(S3·S4)에서 S0로 내려왔을 때만 한 마디. */
  recoveredLine: "정상 상태로 돌아왔습니다.",
  /** 토글을 켤 때(iOS Safari는 사용자 클릭 안의 첫 발화로 오디오 잠금이 풀린다). */
  enabledLine: "음성 안내를 켭니다.",
  /** 설정 패널의 `음성 테스트` 버튼. */
  testLine: "음성 안내가 켜져 있습니다. 이 소리가 들리면 준비된 거예요.",
  /**
   * 탐색 바를 끌거나 판정이 흔들릴 때 상태가 연달아 바뀐다. 마지막 변경 뒤 이만큼
   * 조용하면 그때 한 번만 말한다(ms).
   */
  settleMs: 700,
  /** 발화 사이 최소 간격(ms). 위험 단계(S3·S4)는 이 제한을 받지 않는다. */
  minIntervalMs: 5000,
  /** 수신 화면에서 경고음(Web Audio)이 먼저 울리고 말이 겹치지 않도록 두는 간격(ms). */
  beepGapMs: 500,
  /** 음성 안내 켜짐/꺼짐을 기억하는 localStorage 키. */
  storageKey: "overflow-alarm:speech",
} as const;

export const DEFAULT_ROI: RoiRect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
export const MIN_ROI_SIZE = 0.08;

export const FRAME = {
  sampleFps: 5, // 장변 640px로 리사이즈한 뒤 초당 5장
  baseLongSide: 640,
  roiLongSide: 512, // VLM 입력용 ROI 크롭
  jpegQuality: 0.8,
  previewSizePx: 64, // 우측 하단 크롭 미리보기
} as const;

export interface StateMeta {
  code: StateCode;
  labelKo: string;
  actionKo: string;
  /** 색 + 아이콘 + 텍스트 3중 표기에서 아이콘 이름(색만으로 구분하지 않기 위함) */
  icon: "check" | "ripple" | "waves" | "alert" | "smoke";
  chipClass: string;
  dotClass: string;
  barColor: string;
}

export const STATES: Record<StateCode, StateMeta> = {
  S0: {
    code: "S0",
    labelKo: "안전(잔잔)",
    actionKo: "가만히",
    icon: "check",
    chipClass: "bg-slate-100 text-slate-800 ring-1 ring-slate-300",
    dotClass: "bg-slate-500",
    barColor: "#64748b",
  },
  S1: {
    code: "S1",
    labelKo: "예열(잔기포)",
    actionKo: "지켜보기",
    icon: "ripple",
    chipClass: "bg-blue-50 text-blue-900 ring-1 ring-blue-300",
    dotClass: "bg-blue-600",
    barColor: "#2563eb",
  },
  S2: {
    code: "S2",
    labelKo: "팔팔 끓음",
    actionKo: "가서 보기",
    icon: "waves",
    chipClass: "bg-amber-50 text-amber-900 ring-1 ring-amber-400",
    dotClass: "bg-amber-500",
    barColor: "#d97706",
  },
  S3: {
    code: "S3",
    labelKo: "넘침 위험",
    actionKo: "불 줄이기",
    icon: "alert",
    chipClass: "bg-red-50 text-red-900 ring-1 ring-red-400",
    dotClass: "bg-red-600",
    barColor: "#dc2626",
  },
  // 물이 다 졸아 냄비 바닥이 드러나고 눌어붙다가 검게 타는 단계.
  // 넘침(S3)과 원인이 다르므로 색도 아이콘도 다르게 준다(숯빛 + 연기 아이콘).
  S4: {
    code: "S4",
    labelKo: "탄화 위험",
    actionKo: "불 끄고 환기",
    icon: "smoke",
    chipClass: "bg-stone-800 text-stone-50 ring-1 ring-stone-900",
    dotClass: "bg-stone-900",
    barColor: "#44403c",
  },
};

export const STATE_ORDER: StateCode[] = ["S0", "S1", "S2", "S3", "S4"];

/**
 * 조리 용기가 보이지 않을 때의 표시 상태(`미탐지`).
 * S0~S4 다섯 단계와 별개이며, 5단계 칩은 모두 비활성으로 둔다
 * (2026-11-30 사용자 요청: "냄비 화면이 아닌 것도 구분해 주라. 미탐지로").
 * 색은 중립 회색 하나만 쓰고, 아이콘(돋보기)과 글자(미탐지)를 함께 붙여 색만으로 구분하지 않는다.
 */
export interface NoPotMeta {
  code: "NONE";
  labelKo: string;
  /** 배지 옆 보조 문구(왜 5단계가 아닌지) */
  subLabelKo: string;
  actionKo: string;
  icon: "search";
  chipClass: string;
  dotClass: string;
  barColor: string;
}

export const NO_POT: NoPotMeta = {
  code: "NONE",
  labelKo: "미탐지",
  subLabelKo: "냄비 화면 아님",
  actionKo: "냄비를 비춰 주세요",
  icon: "search",
  chipClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-300",
  dotClass: "bg-slate-400",
  barColor: "#94a3b8",
};

/** 미탐지 상태에서 화면·로그가 쓰는 문구. 냄비가 없을 때는 5단계 판정을 하지 않는다. */
export const NO_POT_TEXT = {
  /** 배지 아래·근거 자리에 남기는 한 줄 */
  hint: "조리 용기(냄비·프라이팬·주전자·뚝배기)가 보이지 않아 5단계 판정을 하지 않았습니다.",
  /** VLM이 pot_present=false일 때 캡션이 비어 있을 경우의 대체 문장 */
  captionKo: "냄비나 프라이팬이 보이지 않습니다. 화면에 냄비를 비춰 주세요.",
  captionEn: "No pot or pan is visible. Please point the camera at the pot.",
  /** 로그를 펼쳤을 때 판정 근거 줄 */
  basis: "VLM이 ROI에서 조리 용기를 찾지 못함(pot_present=false) → 미탐지",
  /** 휴리스틱이 화면을 거의 못 볼 때(암흑·렌즈 가림)의 근거 줄 */
  darkBasis: "ROI 평균 밝기가 거의 0 → 영상 없음으로 보고 미탐지 처리",
} as const;

/** 단계별 화면 경고 문구. 기준선 설정과 무관하게 '지금 할 일'을 한 줄로 알린다. */
export const STATE_ALERTS: Partial<Record<StateCode, { title: string; detail: string }>> = {
  S3: {
    title: "거품이 테두리까지 찼습니다",
    detail: "넘치기 전에 불을 줄이거나 냄비를 옮겨 주세요.",
  },
  S4: {
    title: "수분 증발 · 바닥 눌어붙음/탄화 위험",
    detail: "물이 거의 다 졸았습니다. 지금 불을 끄고 창문을 열어 환기해 주세요.",
  },
};

/**
 * 5개 상태 + 연기 플래그의 기준 문장(설계서 §3.5). 문장만 고쳐 다른 요리로 확장한다.
 *
 * `ko`는 화면·로그에 보이는 대표 문장이고, `koVariants`는 의미 임베딩 판정에 쓰는 같은 상태의
 * 변형 문장들이다. 한 문장만 쓰면 실제 VLM 캡션과 문장 모양(길이·말투)이 어긋나 판정이 흔들려서
 * (예: "냄비 바닥이 검게 타고 있는 상태입니다."가 S4가 아니라 S1로 판정됨), 상태마다 여러 문장을
 * 임베딩해 평균(정규화한 센트로이드)을 프로토타입으로 쓴다. 최초 1회만 임베딩한다.
 * 문장 수는 상태마다 3개로 맞춘다 — 한 상태만 문장이 많으면 그 상태의 일반 단어(냄비·물)가
 * 평균에 더 실려 다른 상태의 캡션까지 그쪽으로 끌어당기는 것을 실제 샘플 프레임에서 확인했다.
 */
export const PROTOTYPES: Array<{
  key: StateCode | "SMOKE";
  labelKo: string;
  en: string;
  ko: string;
  /** 의미 임베딩용 변형 문장. SMOKE는 임베딩 판정에 쓰지 않으므로 없다. */
  koVariants?: string[];
}> = [
  {
    key: "S0",
    labelKo: "안전(잔잔)",
    en: "The water in the pot is still and the surface barely moves. No bubbles and no steam are visible.",
    ko: "물이 잔잔하고 표면이 거의 움직이지 않는다. 기포와 수증기가 보이지 않는다.",
    koVariants: [
      // 2026-12-01 보강: S0 문장이 전부 '물'만 말해서 "냄비 안에 크림이 부어지고 있습니다" 같은
      // 물이 아닌 액체 캡션이 어느 상태와도 가깝지 않게 잡혔다. 액체 일반(크림·우유·국물)을 덮어 준다.
      "냄비 속 액체(물·크림·국물)가 잔잔하고 표면이 평평하다. 기포도 김이도 보이지 않는다.",
      "크림이나 국물 같은 액체가 담긴 채로 가만히 있고 거품이 전혀 없다.",
      "냄비에 액체를 붓고 있지만 아직 끓지 않아 액면이 고요하고 기포가 올라오지 않는다.",
    ],
  },
  {
    key: "S1",
    labelKo: "예열(잔기포)",
    en: "Small bubbles rise occasionally from the bottom and edges of the pot, while the water surface stays calm.",
    ko: "냄비 바닥과 가장자리에서 작은 기포가 드문드문 올라오고, 액면은 아직 잔잔하다.",
    koVariants: [
      "작은 기포가 냄비 바닥에서 드문드문 올라오기 시작한다.",
      "표면은 아직 조용하지만 잔기포가 몇 개 보인다.",
      "물이 데워지며 가는 기포가 가장자리에서 조금씩 생긴다.",
    ],
  },
  {
    key: "S2",
    labelKo: "팔팔 끓음",
    en: "Large bubbles burst across the whole surface, the water rolls and churns, and a column of steam rises.",
    ko: "표면 전체에서 큰 기포가 활발히 터지고 액면이 요동치며 수증기가 올라온다.",
    koVariants: [
      "큰 기포가 표면 전체에서 활발히 터지고 물이 요동친다.",
      "물이 팔팔 끓어 수증기 기둥이 올라온다.",
      "끓는 물에서 기포가 계속 솟아올라 액면이 크게 흔들린다.",
    ],
  },
  {
    key: "S3",
    labelKo: "넘침 위험",
    en: "Foam has climbed close to the rim, the surface is swollen and rising, and liquid wets or spills over the edge.",
    ko: "거품이 테두리까지 차올라 넘칠 듯하고 액면이 부풀어 있다. 테두리에 물기가 번지거나 흘러내린다.",
    koVariants: [
      "흰 거품이 냄비 테두리까지 차올라 넘치기 직전이다.",
      "거품이 가장자리를 넘어 흘러내리고 있다.",
      "부푼 거품층이 냄비 위쪽까지 올라와 있다.",
    ],
  },
  {
    key: "S4",
    labelKo: "탄화 위험",
    en: "The water has boiled down or an opaque liquid such as cream or sauce has browned and stuck to the pot; a dried-on ring is left on the inner wall above the lower water line, the bottom is scorched, and gray or black smoke rises from the burning residue.",
    ko: "물이 거의 졸았거나 크림·소스가 갈색으로 눌어붙어 냄비 바닥이 타 들어가며, 수면이 내려간 안쪽 벽에는 눌어붙은 띠가 남고 눌어붙은 자리에서 회색·검은 연기가 올라온다.",
    koVariants: [
      // 2026-12-02 보강: 기존 S4 문장이 모두 '물이 졸고 바닥이 검게 탔다'뿐이라, 생크림·우유·소스처럼
      // 불투명한 액체가 바닥을 덮은 채 가장자리부터 갈색으로 눌어붙는 캡션이 S4에 붙지 않았다.
      // 세 문장은 그대로 유지하되(상태마다 3개 규칙), 물이 졸은 경우와 불투명 액체 갈변 경우를 나눠 덮는다.
      // 2026-12-02 추가: 물이 졸면 거품이 먼저 사라져 액면이 잔잔해지므로, 수면이 내려간 냄비 안쪽 벽에
      // 남은 눌어붙은 띠(잔여물)를 S4 문장에 넣어 '거품 없음' 캡션이 S0로 끌려가지 않게 한다.
      "물이 거의 졸아 수면이 내려가고 냄비 안쪽 벽에 눌어붙은 띠가 드러났으며, 바닥이 시커멓게 눌어붙어 검은 연기가 올라온다.",
      "생크림·우유·소스가 냄비 안쪽 벽과 가장자리부터 갈색으로 눌어붙으며 타들어 가고 얇은 연기가 난다.",
      "불투명한 액체가 바닥을 덮고 있어도 표면과 가장자리가 누렇게 갈변해 눌어붙고 탄 자국이 번진다.",
    ],
  },
  {
    key: "SMOKE",
    labelKo: "연기(단계 위 승격 플래그)",
    en: "Smoke appears while the pot is still boiling; any smoke raises the judgement to S4 even when the surface still looks calm.",
    ko: "아직 끓는 중이라도 연기가 보이면 표면이 잔잔해 보여도 판정을 S4로 올린다.",
  },
];

/** GitHub Pages 서브패스 배포(NEXT_PUBLIC_BASE_PATH)에서 public 자산 경로에 붙는 접두어. */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** public/ 기준 절대 경로(/samples/…)를 배포 경로에 맞춘다. 로컬에서는 그대로다. */
export function publicAssetPath(path: string): string {
  return `${BASE_PATH}${path}`;
}

export interface SampleClip {
  id: string;
  label: string;
  path: string;
  note: string;
  expectedState: StateCode;
  /** 영상 길이(초). 없으면 모의 판정을 돌리지 않는다. */
  durationSec?: number;
  /**
   * 샘플 모드에서도 모의 캡션·위험 점수를 흘려 보내기 위한 구간표.
   * 실제 추론 결과가 아니라, 클립의 단계를 화면에서 함께 보여 주기 위한 모의 타임라인이다.
   * 단일 장면 클립은 클립 전체를 덮는 구간 하나만 둔다. 3단계에서 실 추론이 붙으면 이 표를 대신 쓴다.
   */
  timeline?: SampleSegment[];
  credit?: string;
  sourceUrl?: string;
}

/** 샘플 타임라인의 한 구간. 문장·근거를 구간별로 덮어쓸 수 있다. */
export interface SampleSegment {
  from: number;
  to: number;
  state: StateCode;
  /** 이 구간의 모의 위험도 중심값(0~100). 없으면 MOCK_RISK_CENTER를 쓴다. */
  risk?: number;
  captionKo?: string;
  captionEn?: string;
  /** 구간에서 실제로 보이는 근거를 따로 적고 싶을 때. 없으면 상태 기본값을 쓴다. */
  evidence?: Evidence;
}

/**
 * 모의 모드에서 재생하는 실제 끓는 물 클립.
 * 직접 촬영본(11/30 예정)이 준비되기 전까지 쓰는 무료 스톡 영상이며,
 * 45초 모의 세션 동안 반복 재생된다. 값은 모의 데이터이고 영상만 실제다.
 */
export const MOCK_VIDEO = {
  path: "/samples/mock_boiling.mp4",
  label: "실제 끓는 물 클립(12초 반복)",
  credit: "영상: Pexels 무료 클립(Pexels License)",
  sourceUrl: "https://www.pexels.com/video/20711894/",
} as const;

/**
 * 샘플 탭에 보여 줄 클립. 컷이 바뀌지 않아 한 장면을 끝까지 볼 수 있는 세 클립만 둔다
 * (예열·잔기포 S1 → 팔팔 끓음 S2 → 넘침 직전 S3). 파일명 규칙(설계서 §6.2)은 그대로 두고,
 * 나머지 상태(00·탄화·오탐)는 촬영본이 들어오면 다시 넣는다.
 *
 * 01_preheat는 2026-11-29에 04_scorched.mp4의 첫 컷(작은 냄비에서 물이 데워지는 장면)만
 * 잘라 낸 것이고, 02_boil은 모의 탭이 쓰는 끓는 물 클립을 같은 파일로 그대로 가리킨다(중복 저장 없음).
 * 03_overflow는 2026-12-01에 실제로 끊어 넘치려는 장면(파스타 물 거품이 테두리까지 차오름)으로
 * 바꿨다. 그 전에는 02_boil과 같은 파일을 가리켜 두 샘플이 같은 영상이었다.
 */
export const SAMPLES: SampleClip[] = [
  {
    id: "01_preheat",
    label: "01_preheat · 예열·잔기포",
    path: "/samples/01_preheat.mp4",
    note: "단일 컷 5.5초(무료 스톡 첫 장면)",
    expectedState: "S1",
    durationSec: 5.5,
    credit: "영상: Pexels 무료 클립(Pexels License)",
    sourceUrl: "https://www.pexels.com/video/39336844/",
    // 한 장면이 이어지므로 구간을 나누지 않는다. 위험도는 휴리스틱의 S1 기본값(HEURISTIC_RISK)과 같다.
    timeline: [
      {
        from: 0,
        to: 5.5,
        state: "S1",
        risk: 34,
        captionKo: "작은 냄비 바닥에서 기포가 올라오며 물이 데워지고 있습니다.",
        captionEn:
          "Small bubbles are rising from the bottom of the small pot as the water heats up.",
      },
    ],
  },
  {
    id: "02_boil",
    label: "02_boil · 팔팔 끓음",
    path: "/samples/mock_boiling.mp4",
    note: "모의 탭과 같은 12초 끓는 물 클립(파일 공유)",
    expectedState: "S2",
    durationSec: 12.4,
    credit: "영상: Pexels 무료 클립(Pexels License)",
    sourceUrl: "https://www.pexels.com/video/20711894/",
    // 위험도는 휴리스틱의 S2 기본값(HEURISTIC_RISK)과 같다.
    timeline: [
      {
        from: 0,
        to: 12.4,
        state: "S2",
        risk: 58,
        captionKo: "물이 팔팔 끓으며 수면 전체에서 기포가 터지고 김이 올라옵니다.",
        captionEn:
          "The water is at a rolling boil, with bubbles bursting across the whole surface and steam rising.",
      },
    ],
  },
  {
    id: "03_overflow",
    label: "03_overflow · 넘침 직전",
    path: "/samples/03_overflow.mp4",
    note: "거품이 냄비 테두리까지 차오르는 단일 컷(10초)",
    expectedState: "S3",
    durationSec: 10,
    credit: "영상: Wikimedia Commons 'Pot of pasta boiling over' — Anselm Schüler, CC BY-SA 4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Pot_of_pasta_boiling.webm",
  },
];

/** 샘플 모드를 열면 가장 먼저 보이는 클립. 시연은 넘침부터 시작한다. */
export const DEFAULT_SAMPLE_ID = "03_overflow";

export function findSample(id: string): SampleClip | undefined {
  return SAMPLES.find((s) => s.id === id);
}

/**
 * 모의 세션 구간(설계서 §4.3 + 11/28 탄화 단계 추가).
 *  0~7 S0 → 7~15 S1 → 15~25 S2 → 25~35 S3 → 35~45 S4(탄화)
 *
 * 2026-11-29 발표 시연용으로 110초 각본을 45초로 압축했다(사용자 요청). 단계 순서는 그대로
 * 두고 구간 길이만 줄였으며, 물이 줄어드는 S2 구간(옛 85~95초)은 발표에서 설명이 겹쳐 빼서
 * S3 다음에 바로 S4로 간다.
 *
 * 구간마다 관찰 문장을 여러 개 두고 `captionRotateSec`마다 번갈아 쓴다. 상태 하나에
 * 문장 하나만 두면 같은 줄이 한 구간 내내 그대로 반복되어 기계적으로 읽혀서(2026-11-29 사용자 지적)
 * 실제로 냄비를 보며 말하는 것처럼 문장을 나눴다. 문장에는 픽셀 비율 같은 수치를 넣지 않는다
 * — 수치는 판정 근거(evidence·basis) 쪽에 남기고, 캡션은 보이는 상황만 말한다.
 */
export const MOCK_SESSION = {
  durationSec: 45,
  tickMs: 1000,
  /** 같은 구간 안에서 관찰 문장을 바꾸는 간격(초) */
  captionRotateSec: 3,
  segments: [
    {
      from: 0,
      to: 7,
      state: "S0" as StateCode,
      captionsKo: [
        "물 표면이 잔잔하고 기포가 보이지 않습니다. 아직 끓기 전이라 그대로 두어도 됩니다.",
        "냄비 속이 조용합니다. 수면이 평평하고 김도 거의 올라오지 않습니다.",
        "물이 데워지기 전이라 표면이 가만히 있습니다. 넘칠 기미는 없습니다.",
      ],
      captionsEn: [
        "The water surface is still with no bubbles. It has not started boiling yet, so it can be left alone.",
        "The pot is quiet: the surface is flat and almost no steam is rising.",
        "The surface is calm before heating. There is no sign of it boiling over.",
      ],
    },
    {
      from: 7,
      to: 15,
      state: "S1" as StateCode,
      captionsKo: [
        "바닥에서 작은 기포가 하나둘 올라오기 시작했습니다. 표면은 아직 조용한 편입니다.",
        "가장자리에 잔기포가 맺혔습니다. 물이 데워지는 중이라 조금만 지켜보면 좋겠습니다.",
        "작은 기포가 드문드문 올라옵니다. 아직 넘칠 만큼 부풀지는 않았습니다.",
      ],
      captionsEn: [
        "Small bubbles are starting to rise from the bottom. The surface is still fairly calm.",
        "Fine bubbles have formed along the edge. The water is heating up, so it is worth a quick look.",
        "A few small bubbles rise now and then. The surface has not swollen enough to spill.",
      ],
    },
    {
      from: 15,
      to: 25,
      state: "S2" as StateCode,
      captionsKo: [
        "물이 팔팔 끓습니다. 큰 기포가 터지고 수면이 요동치며 김이 올라옵니다.",
        "끓는 기포가 수면 전체에서 터집니다. 거품은 아직 테두리까지 오르지 않았습니다.",
        "물이 크게 끓고 있습니다. 김이 올라오고 수면이 계속 흔들립니다.",
      ],
      captionsEn: [
        "The water is at a rolling boil: large bubbles burst, the surface churns, and steam rises.",
        "Bubbles are bursting across the whole surface. The foam has not reached the rim yet.",
        "The water is boiling hard, with steam rising and the surface moving constantly.",
      ],
    },
    {
      from: 25,
      to: 35,
      state: "S3" as StateCode,
      captionsKo: [
        "흰 거품이 냄비 벽을 타고 테두리까지 차올랐습니다. 넘치기 전에 불을 줄여 주세요.",
        "거품이 부풀어 수면이 냄비 위쪽까지 올라왔습니다. 지금 불을 줄이지 않으면 넘칩니다.",
        "테두리에 거품이 닿을 만큼 올라왔습니다. 냄비를 옮기거나 불을 낮춰 주세요.",
      ],
      captionsEn: [
        "White foam has climbed the pot wall to the rim. Turn the heat down before it spills.",
        "The foam has swollen and the surface has risen high in the pot. It will overflow unless the heat is lowered now.",
        "The foam has reached the rim. Move the pot or lower the heat.",
      ],
    },
    {
      from: 35,
      to: 45,
      state: "S4" as StateCode,
      captionsKo: [
        "물기가 거의 다 졸아 냄비 바닥이 드러났습니다. 눌어붙은 자리에서 연기가 피어오릅니다.",
        "냄비 바닥이 검게 변하며 눌어붙고 있습니다. 연기가 올라오니 불을 끄고 환기하세요.",
        "물이 거의 남지 않아 바닥이 탔습니다. 탄 자리에서 연기가 나니 지금 불을 끄셔야 합니다.",
      ],
      captionsEn: [
        "Almost all the water has boiled off and the bottom is exposed. Smoke is rising from burned residue.",
        "The bottom of the pot is turning black and sticking. Turn the heat off and ventilate.",
        "There is almost no water left and the bottom has burned. Smoke is rising, so turn the heat off now.",
      ],
    },
  ],
} as const;

/**
 * 모의 위험도 중심값. 설계서 §3.3 표의 상태별 위험도 범위(S0 0~20, S1 20~45,
 * S2 45~70, S3 85~100)의 중앙값이다. S4(탄화)는 11/28 사용자 요청으로 추가했고
 * 위험도 범위 95~100의 중앙값을 쓴다. 실제 측정값이 아니라 화면 확인용 모의값이다.
 */
export const MOCK_RISK_CENTER: Record<StateCode, number> = {
  S0: 10,
  S1: 32,
  S2: 57,
  S3: 92,
  S4: 98,
};

/** 모의 위험도 흔들림 폭(±). */
export const MOCK_RISK_JITTER = 5;

/** 모의 캡션 신뢰도 범위. */
export const MOCK_CONFIDENCE = { min: 0.62, max: 0.9 } as const;

/** 모의 캡션 지연(ms). 실제 측정 전이므로 화면에도 "모의"로 표기한다. */
export const MOCK_CAPTION_LATENCY_MS = { min: 1200, max: 2400 } as const;

export const MODE_LABELS: Array<{ id: Mode; label: string }> = [
  { id: "mock", label: "모의" },
  { id: "sample", label: "샘플" },
  { id: "file", label: "파일" },
  { id: "webcam", label: "웹캠" },
  { id: "receive", label: "수신" },
];

export const HELP_TEXT = {
  roi: "영상 위를 드래그해 냄비 영역(ROI)을 지정합니다. ROI 안쪽을 끌면 이동, 모서리를 끌면 크기 조절입니다. ROI가 선택된 상태에서 방향키로 이동, Shift+방향키로 크기 조절이 됩니다.",
  webcamSecure:
    "웹캠은 HTTPS 또는 localhost에서만 동작합니다. 주소가 http://로 시작하면 브라우저가 카메라를 막습니다.",
  rotation:
    "화면 회전 버튼을 누르면 폰을 돌리지 않고 영상만 90°씩 돌려 볼 수 있습니다. 세로 화면에서는 한 번 눌러 세로로 채워 보세요. ROI 좌표는 회전과 무관하게 영상 기준으로 유지됩니다.",
  sampleMissing:
    "샘플 영상 파일이 아직 없습니다. public/samples/ 폴더에 파일명 규칙대로 mp4를 넣으면 재생됩니다.",
  sampleSimulated:
    "타임라인 데모에서는 영상만 실제이고 옆의 캡션·위험도·단계 판정은 미리 짜 둔 모의 타임라인입니다. `실시간 VLM 분석`으로 바꾸면 같은 영상을 실제 VLM+임베딩 파이프라인에 태웁니다(키가 없으면 휴리스틱).",
  sampleLive:
    "실시간 VLM 분석은 샘플 영상을 재생하면서 실제 VLM+임베딩 파이프라인을 돌립니다. 설정에 VLM 키를 넣어야 하고, 키가 없으면 같은 파이프라인의 오프라인 휴리스틱으로 도는 것을 화면에 그대로 밝힙니다.",
  seek:
    "탐색 바로 원하는 지점으로 바로 이동하고, −5초·+5초로 앞뒤를 건너뜁니다(모의·샘플·파일 모드). 모의 세션과 샘플의 타임라인 데모는 이동한 지점의 단계·위험도·캡션으로 바로 맞춰지고, 실시간 분석은 이동한 지점부터 새로 분석합니다. 배속은 0.5x(느리게)부터 2x까지 있고, 올리면 모의 타이머와 영상이 함께 빨라집니다.",
  sampleLoop:
    "샘플 영상은 클립이 끝나면 자동으로 반복 재생됩니다(시간축은 계속 이어짐). 실시간 VLM 분석을 켜면 0.5x로 시작해 짧은 클립에서도 판정이 여러 번 쌓이고, 배속 버튼으로 1x·1.5x·2x로 바꿀 수 있습니다.",
  baseline:
    "분석을 시작한 첫 화면이 '아직 정상일 때'의 기준 프레임입니다. 지금 화면과 함께 VLM에 보내, 기준에 이미 있던 그을음·검은 코팅은 탄화로 보지 않고 새로 검어진 부분이나 연기만 탄화로 봅니다. 냄비를 바꿨거나 화면을 옮겼으면 `기준 다시 잡기`를 한 번 눌러 주세요.",
  mockVideoMissing:
    "모의 영상(public/samples/mock_boiling.mp4)을 불러오지 못했습니다. 파일이 있는지 확인해 주세요. 판정·로그는 그대로 재생됩니다.",
  mockVideoNote:
    "모의 모드 영상은 직접 촬영본이 준비되기 전까지 Pexels 무료 클립(12초)을 반복 재생합니다. 화면의 위험도·캡션은 45초 모의 각본을 따라가므로 영상과 단계가 정확히 겹치지는 않습니다. 탐색 바로 원하는 단계를 바로 띄울 수 있습니다.",
  remote:
    "원격 알림은 무료 공개 릴레이 ntfy.sh를 거쳐 다른 폰으로 갑니다. 방 코드가 곧 토픽 이름이라 아는 사람은 구독할 수 있으니, 발표·시연이 끝나면 새 코드로 바꾸세요. 보내는 것은 단계·위험도·판정 출처(VLM + 임베딩·VLM·휴리스틱)·캡션 문장이고, 단계가 바뀔 때는 그 순간 화면의 작은 캐처(240px 썸네일, 2~3KB)도 함께 보냅니다. 영상은 보내지 않습니다.",
  remoteReceive:
    "같은 방 코드를 ntfy 앱에서 구독하면 이 화면을 닫아도 폰이 잠겨 있어도 푸시 알림을 받습니다. 알림음은 iOS Safari가 사용자 클릭 뒤에만 소리를 내도록 막기 때문에 `알림 수신 시작`을 누를 때 오디오를 함께 열어 둡니다.",
} as const;

/** 웹캠 요청 제원. 휴대폰 세로 화면에서도 16:9 가로 프레임이 먼저 열리게 한다. */
export const WEBCAM_CONSTRAINTS = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  aspectRatio: { ideal: 16 / 9 },
  facingMode: { ideal: "environment" },
} as const;

/** 화면 회전 버튼이 넘기는 각도(도). */
export const VIEW_ROTATIONS = [0, 90, 180, 270] as const;
export type ViewRotation = (typeof VIEW_ROTATIONS)[number];

/**
 * 영상 칸의 세로 길이 상한(뷰포트 높이 대비 %). 세로 영상이나 90° 회전처럼 칸이 세로로 길어질 때
 * 한 화면에서 판정 카드까지 함께 보이도록 묶는다. 가로 영상 칸에는 적용하지 않는다.
 */
export const STAGE_MAX_HEIGHT_VH = 72;
