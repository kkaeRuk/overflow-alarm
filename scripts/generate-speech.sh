#!/usr/bin/env bash
# 상태 안내 음성(mp3)을 미리 만든다.
#
#   pip install edge-tts
#   bash scripts/generate-speech.sh
#
# 문구는 src/lib/config.ts 의 SPEECH·SPEECH_LINES 와 같아야 한다. 문구를 바꾸면
# 여기도 함께 고치고 다시 돌린 뒤 public/audio/*.mp3 를 커밋한다.
# 음성: ko-KR-SunHiNeural(한국어 여성, 아나운서 톤). 차분하게 들리도록 속도만 살짝 늦춘다.
set -euo pipefail
cd "$(dirname "$0")/.."

VOICE="ko-KR-SunHiNeural"
RATE="-4%"
OUT="public/audio"
mkdir -p "$OUT"

speak() {
  local name="$1"
  local text="$2"
  python3 -m edge_tts --voice "$VOICE" --rate="$RATE" --text "$text" --write-media "$OUT/$name.mp3"
  echo "  $OUT/$name.mp3"
}

echo "음성 생성: $VOICE (rate $RATE)"
speak "s1"        "예열 중입니다. 잔기포가 올라오고 있어요."
speak "s2"        "팔팔 끓고 있습니다."
speak "s3"        "넘침 위험! 불을 줄여 주세요."
speak "s4"        "탄화 위험! 지금 불을 끄고 환기해 주세요."
speak "recovered" "정상 상태로 돌아왔습니다."
speak "enabled"   "음성 안내를 켭니다."
speak "test"      "음성 안내가 켜져 있습니다. 이 소리가 들리면 준비된 거예요."
echo "완료: $(ls -1 "$OUT"/*.mp3 | wc -l)개"
