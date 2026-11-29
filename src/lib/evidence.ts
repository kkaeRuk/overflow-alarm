import type { Evidence, LiveSource } from "./types";

const BUBBLE_SIZE = { none: "없음", small: "작음", large: "큼" } as const;
const BUBBLE_DENSITY = { none: "없음", sparse: "드문드문", dense: "촘촘" } as const;
const SURFACE = { still: "정지", gentle: "미세 유동", rolling: "요동", rising: "부풂" } as const;
const FOAM = { none: "없음", low: "낮음", mid: "중간", near_rim: "테두리 근접" } as const;
const STEAM = { none: "없음", thin: "엷음", plume: "기둥" } as const;
const SMOKE_COLOR = { none: "없음", white: "흰색", gray: "회색", blue_gray: "청회색" } as const;
const POT_BOTTOM = { normal: "정상", darkening: "어두워짐", blackened: "검게 탐" } as const;
const SPILL = { none: "없음", rim: "테두리", outside: "바깥" } as const;

/** evidence는 화면·로그·발표 자료에서 같은 말로 읽히도록 한국어 라벨을 한 곳에서 만든다. */
export function describeEvidence(evidence: Evidence): Array<{ label: string; value: string }> {
  return [
    {
      label: "기포",
      value: `${BUBBLE_SIZE[evidence.bubbles.size]} · ${BUBBLE_DENSITY[evidence.bubbles.density]}`,
    },
    { label: "액면", value: SURFACE[evidence.surface] },
    { label: "거품 높이", value: FOAM[evidence.foamHeight] },
    { label: "수증기", value: STEAM[evidence.steam] },
    {
      label: "연기",
      value: evidence.smoke.present ? SMOKE_COLOR[evidence.smoke.color] : "없음",
    },
    { label: "냄비 바닥", value: POT_BOTTOM[evidence.potBottom] },
    {
      label: "넘침",
      value: evidence.spill.present ? `있음 · ${SPILL[evidence.spill.location]}` : "없음",
    },
  ];
}

/**
 * 판정 출처 표기. 화면 어디서든 같은 문구를 쓰도록 한 곳에서 만든다.
 * 키가 없을 때만 "키 미입력 폴백"이고, 키가 있는데 VLM·임베딩이 실패한 경우는 그 사실을 따로 적는다.
 */
export function liveSourceLabel(
  source: LiveSource | null,
  options: { hasKey: boolean; vlmError?: string | null; embeddingError?: string | null },
): string {
  if (source === "vlm+embedding") return "VLM + 임베딩";
  if (source === "vlm") return "VLM";
  if (source === "heuristic") {
    if (!options.hasKey) return "휴리스틱(키 미입력 폴백)";
    if (options.embeddingError) return "휴리스틱(임베딩 실패 폴백)";
    return "휴리스틱(VLM 실패 폴백)";
  }
  return "대기";
}
