// 모든 임계값·프로토타입 문장·샘플 목록·ROI 기본값은 이 파일에서만 온다.
// 컴포넌트에 숫자를 직접 쓰지 않는다(설계서 §4.2 규칙 6).

import type { RoiRect, Settings, StateCode } from "./types";

export const APP = {
  title: "끓어 넘침 알리미",
  subtitle: "카메라가 끓는 상태를 문장으로 읽고, 의미로 판정합니다",
  stage: "1~2단계",
  stageNote: "화면 골격 + 영상 입력(샘플·파일·웹캠). 판정·로그는 모의 데이터입니다.",
  mockBadge: "모의 데이터",
  livePendingNote:
    "영상 입력만 연결된 상태입니다. 캡션·판정 파이프라인은 3단계에서 붙습니다.",
} as const;

export const DEFAULT_SETTINGS: Settings = {
  caution: 60, // 주의 기준선
  danger: 85, // 위험 기준선
  analysisFps: 5, // 프레임 샘플링 주기
  chartWindowSec: 60, // 위험도 차트 표시 구간
};

export const SETTINGS_BOUNDS = {
  caution: { min: 10, max: 95 },
  danger: { min: 15, max: 99 },
  analysisFps: { min: 1, max: 10 },
  chartWindowSec: { min: 15, max: 180 },
} as const;

/** 판정 규칙 초기값(설계서 §3.3). 3단계에서 risk.ts가 이 값을 읽는다. */
export const HYSTERESIS_SEC = { enter: 1.5, exit: 3 } as const;
export const SOFTMAX_TAU = 0.05;
export const PROB_SMOOTHING_WINDOW = 3;
export const MOTION_GATE_LOW = 6;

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
  icon: "check" | "ripple" | "waves" | "alert";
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
};

export const STATE_ORDER: StateCode[] = ["S0", "S1", "S2", "S3"];

/** 4개 상태 + 연기 플래그의 기준 문장(설계서 §3.5). 문장만 고쳐 다른 요리로 확장한다. */
export const PROTOTYPES: Array<{
  key: StateCode | "SMOKE";
  labelKo: string;
  en: string;
  ko: string;
}> = [
  {
    key: "S0",
    labelKo: "안전(잔잔)",
    en: "The water in the pot is still and the surface barely moves. No bubbles and no steam are visible.",
    ko: "물이 잔잔하고 표면이 거의 움직이지 않는다. 기포와 수증기가 보이지 않는다.",
  },
  {
    key: "S1",
    labelKo: "예열(잔기포)",
    en: "Small bubbles rise occasionally from the bottom and edges of the pot, while the water surface stays calm.",
    ko: "냄비 바닥과 가장자리에서 작은 기포가 드문드문 올라오고, 액면은 아직 잔잔하다.",
  },
  {
    key: "S2",
    labelKo: "팔팔 끓음",
    en: "Large bubbles burst across the whole surface, the water rolls and churns, and a column of steam rises.",
    ko: "표면 전체에서 큰 기포가 활발히 터지고 액면이 요동치며 수증기가 올라온다.",
  },
  {
    key: "S3",
    labelKo: "넘침 위험",
    en: "Foam has climbed close to the rim, the surface is swollen and rising, and liquid wets or spills over the edge.",
    ko: "거품이 테두리까지 차올라 넘칠 듯하고 액면이 부풀어 있다. 테두리에 물기가 번지거나 흘러내린다.",
  },
  {
    key: "SMOKE",
    labelKo: "연기·탄화(별도 플래그)",
    en: "Gray or blue-gray smoke rises apart from the bubbles, and the bottom of the pot looks dark or blackened.",
    ko: "기포와 무관하게 회색 연기가 피어오르고 냄비 바닥이 검게 변해 있다.",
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
}

/**
 * 모의 모드에서 재생하는 실제 끓는 물 클립.
 * 직접 촬영본(11/30 예정)이 준비되기 전까지 쓰는 무료 스톡 영상이며,
 * 90초 모의 세션 동안 반복 재생된다. 값은 모의 데이터이고 영상만 실제다.
 */
export const MOCK_VIDEO = {
  path: "/samples/mock_boiling.mp4",
  label: "실제 끓는 물 클립(13초 반복)",
  credit: "영상: Pexels 무료 클립(Pexels License)",
  sourceUrl: "https://www.pexels.com/video/20711894/",
} as const;

/** 촬영 클립 파일명 규칙(설계서 §6.2). 파일은 11/30 촬영 후 public/samples/에 넣는다. */
export const SAMPLES: SampleClip[] = [
  {
    id: "00_calm",
    label: "00_calm · 잔잔",
    path: "/samples/00_calm.mp4",
    note: "기준 상태(15초)",
    expectedState: "S0",
  },
  {
    id: "01_bubbles",
    label: "01_bubbles · 잔기포",
    path: "/samples/01_bubbles.mp4",
    note: "약불~중불(20초)",
    expectedState: "S1",
  },
  {
    id: "02_rolling",
    label: "02_rolling · 팔팔 끓음",
    path: "/samples/02_rolling.mp4",
    note: "무료 스톡 클립(13초)",
    expectedState: "S2",
  },
  {
    id: "03_overflow",
    label: "03_overflow · 넘침 직전",
    path: "/samples/03_overflow.mp4",
    note: "무료 스톡 클립(13초, 촬영본 전 임시)",
    expectedState: "S3",
  },
  {
    id: "90_false_hand",
    label: "90_false_hand · 오탐(손)",
    path: "/samples/90_false_hand.mp4",
    note: "오탐 비교용(10초)",
    expectedState: "S0",
  },
  {
    id: "91_false_light",
    label: "91_false_light · 오탐(조명)",
    path: "/samples/91_false_light.mp4",
    note: "오탐 비교용(10초)",
    expectedState: "S0",
  },
];

export const DEFAULT_SAMPLE_ID = "03_overflow";

export function findSample(id: string): SampleClip | undefined {
  return SAMPLES.find((s) => s.id === id);
}

/** 모의 세션 구간(설계서 §4.3). 0~25 S0 → 25~45 S1 → 45~70 S2 → 70~85 S3 → 85~90 S2 */
export const MOCK_SESSION = {
  durationSec: 90,
  tickMs: 1000,
  segments: [
    { from: 0, to: 25, state: "S0" as StateCode },
    { from: 25, to: 45, state: "S1" as StateCode },
    { from: 45, to: 70, state: "S2" as StateCode },
    { from: 70, to: 85, state: "S3" as StateCode },
    { from: 85, to: 90, state: "S2" as StateCode },
  ],
} as const;

/**
 * 모의 위험도 중심값. 설계서 §3.3 표의 상태별 위험도 범위(S0 0~20, S1 20~45,
 * S2 45~70, S3 85~100)의 중앙값이다. 실제 측정값이 아니라 화면 확인용 모의값이다.
 */
export const MOCK_RISK_CENTER: Record<StateCode, number> = {
  S0: 10,
  S1: 32,
  S2: 57,
  S3: 92,
};

/** 모의 위험도 흔들림 폭(±). */
export const MOCK_RISK_JITTER = 5;

/** 모의 캡션 신뢰도 범위. */
export const MOCK_CONFIDENCE = { min: 0.62, max: 0.9 } as const;

/** 모의 캡션 지연(ms). 실제 측정 전이므로 화면에도 "모의"로 표기한다. */
export const MOCK_CAPTION_LATENCY_MS = { min: 1200, max: 2400 } as const;

export const MODE_LABELS: Array<{ id: "mock" | "sample" | "file" | "webcam"; label: string }> = [
  { id: "mock", label: "모의" },
  { id: "sample", label: "샘플" },
  { id: "file", label: "파일" },
  { id: "webcam", label: "웹캠" },
];

export const HELP_TEXT = {
  roi: "영상 위를 드래그해 냄비 영역(ROI)을 지정합니다. ROI 안쪽을 끌면 이동, 모서리를 끌면 크기 조절입니다. ROI가 선택된 상태에서 방향키로 이동, Shift+방향키로 크기 조절이 됩니다.",
  webcamSecure:
    "웹캠은 HTTPS 또는 localhost에서만 동작합니다. 주소가 http://로 시작하면 브라우저가 카메라를 막습니다.",
  sampleMissing:
    "샘플 영상 파일이 아직 없습니다. public/samples/ 폴더에 파일명 규칙대로 mp4를 넣으면 재생됩니다.",
  mockVideoMissing:
    "모의 영상(public/samples/mock_boiling.mp4)을 불러오지 못했습니다. 파일이 있는지 확인해 주세요. 판정·로그는 그대로 재생됩니다.",
  mockVideoNote:
    "모의 모드 영상은 직접 촬영본이 준비되기 전까지 Pexels 무료 클립을 반복 재생합니다. 화면의 위험도·캡션은 모의 데이터입니다.",
} as const;
