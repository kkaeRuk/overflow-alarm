# 촬영 클립 위치

설계서 §6.2의 파일명 규칙대로 mp4를 이 폴더에 넣는다. 앱의 샘플 드롭다운과
모의 모드가 이 파일명을 그대로 쓴다.

| 파일명 | 길이 | 내용 |
|---|---|---|
| `mock_boiling.mp4` | 12.4초(반복) | 모의 모드에서 재생하는 실제 끓는 물 클립 |
| `00_calm.mp4` | 15초 | 잔잔 (S0 기준) — 아직 없음(11/30 촬영 예정) |
| `01_bubbles.mp4` | 20초 | 약불~중불, 바닥에서 잔기포 — 아직 없음(11/30 촬영 예정) |
| `02_rolling.mp4` | 13초 | 강불, 팔팔 끓음 — 지금은 무료 스톡 클립 |
| `03_overflow.mp4` | 12.4초 | 거품이 테두리까지 차오른 끓음 — 지금은 무료 스톡 클립 |
| `04_scorched.mp4` | 16초 | 물이 졸아 바닥이 드러나고 눌어붙다 새까맣게 타며 연기가 나는 과정 — 지금은 무료 스톡 3컷 편집 |
| `90_false_hand.mp4` | 10초 | 잔잔한 상태에서 손이 지나감 (오탐 비교) — 아직 없음 |
| `91_false_light.mp4` | 10초 | 잔잔한 상태에서 조명 on/off (오탐 비교) — 아직 없음 |

규격: 720p(1280×720), 25fps, H.264 MP4, 무음(오디오 트랙 없음), 5~10MB 이하.
파일이 아직 없으면 앱은 안내 문구를 띄우고 다른 모드로 계속 쓸 수 있다.

`04_scorched.mp4`에는 앱 쪽에 **샘플 타임라인**이 붙어 있다(`src/lib/config.ts`의
`SAMPLES` 항목). 실제 컷 경계와 같은 0~6초 S2(작은 냄비에서 물이 끓음) → 6~11초 S4(눌어붙은 팬에서
연기가 오름) → 11~16초 S4(새까맣게 탄 냄비 바닥) 순으로, 재생 위치에 맞춰 캡션·위험도가 1초 간격으로 쌓인다.
영상만 실제이고 판정은 모의값이다(3단계에서 실 추론으로 교체).

## 지금 들어 있는 임시 클립의 출처

직접 촬영본(11/30 예정)이 준비되기 전까지, 모의·샘플 모드가 검은 화면 대신
실제 끓는 물을 보여 주도록 Pexels 무료 영상을 720p H.264로 다시 인코딩해 넣었다.
Pexels License는 출처 표기를 요구하지 않지만, 영상 출처는 앱 화면과 이 문서에 남긴다.

| 파일 | 원본 | 길이 | 라이선스 |
|---|---|---|---|
| `mock_boiling.mp4`, `03_overflow.mp4` | Pexels [20711894](https://www.pexels.com/video/20711894/) — 끓는 물이 담긴 큰 냄비, 거품과 수증기 | 12.4초(끝의 검은 한 프레임 제외) | Pexels License (무료, 수정·재배포 가능) |
| `02_rolling.mp4` | Pexels [7261519](https://www.pexels.com/video/close-up-of-boiling-water-7261519/) — Anna Tarazevich, 냄비 안 끓는 물 클로즈업 | 13초 | Pexels License (무료, 수정·재배포 가능) |
| `04_scorched.mp4` (1컷) | Pexels [39336844](https://www.pexels.com/video/39336844/) — Eudes cs, 가스레인지 위 냄비에서 끓는 물 클로즈업 | 0~6초 | Pexels License |
| `04_scorched.mp4` (2컷) | Pexels [7696837](https://www.pexels.com/video/holding-the-handle-of-a-hot-frying-pan-7696837/) — cottonbro studio, 눌어붙은 자국이 있는 팬에서 연기가 오르는 가스레인지 | 6~11초(원본 0~5초) | Pexels License |
| `04_scorched.mp4` (3컷) | Pexels [36718374](https://www.pexels.com/video/metal-pot-on-gas-stove-with-blue-flame-36718374/) — Magda Ehlers, 새까맣게 탄 냄비 바닥과 파란 가스불 | 11~16초 | Pexels License |

세 클립 모두 오디오를 제거하고 1280×720·25fps·H.264(CRF 23)로 다시 인코딩했다
(`04_scorched.mp4`는 약 1.0MB, 앞뒤 0.5초 크로스페이드). Pexels License는 출처 표기를 요구하지
않지만, 영상 출처는 앱 화면과 이 문서에 남긴다.
