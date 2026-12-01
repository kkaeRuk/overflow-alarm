# CLAUDE.md — 프로젝트 규칙

이 저장소는 DGIST 컴퓨터비전 기말발표용 데모 웹앱 "Stock Overflow"(부제: 실시간 냄비 상태 알리미)다.
아래 규칙을 모든 작업에서 지킨다.

## 스택

Next.js (App Router) + TypeScript strict + Tailwind CSS + Recharts + zustand
(3단계에서 @huggingface/transformers 를 추가한다)

## 원칙

1. 존재하지 않는 API·패키지·모델명을 만들어 쓰지 마라. 확실하지 않으면 코드 대신
   `확인 필요: ...` 주석을 남기고 나에게 물어라.
2. 외부 호출은 전부 `src/lib/adapters/` 아래 인터페이스로 감싸라. 실제 구현과 mock 구현을
   항상 함께 만든다.
   - `interface VlmAdapter { caption(imageDataUrl: string): Promise<Caption> }`
   - `interface EmbedAdapter { embed(text: string): Promise<number[]> }`
3. API 키는 코드·git·빌드 산출물에 넣지 않는다. 이 앱은 GitHub Pages 정적 배포라
   서버 라우트가 없으므로, VLM 키는 **사용자가 설정 패널에서 넣고 브라우저 localStorage에만**
   두며 제공자 API로 브라우저에서 직접 호출한다(`src/lib/vlmClient.ts`). 키를 로그·화면·오류
   메시지에 찍지 않는다.
4. 파일을 통째로 다시 쓰지 말고 필요한 부분만 고친다. 각 단계가 끝나면 git commit 메시지를
   제안한다.
5. 각 단계가 끝나면 `npm run build`와 `npm run lint`를 통과시켜라. 실패하면 고칠 때까지
   반복한다.
6. 모든 임계값·프로토타입 문장·모델 설정은 `src/lib/config.ts` 한 곳에서만 온다. 컴포넌트에
   숫자를 하드코딩하지 마라.

## 금지

- 실제로 측정하지 않은 성능 수치·정확도·지연을 UI, 주석, README에 쓰지 마라. 빈칸 또는
  "측정 예정"으로 둔다.
- 색만으로 상태를 구분하는 UI를 만들지 마라. 색 + 아이콘 + 텍스트를 함께 쓴다.
- 초당 3회를 넘는 점멸 애니메이션을 만들지 마라(접근성 위반).

## 이 저장소의 현재 상태

- 완료: 1~2단계(화면 골격, 모의 세션, 샘플·파일·웹캠 입력, ROI, 5fps 프레임 샘플링,
  ROI 크롭 미리보기) + 3단계 실시간 분석(휴리스틱 `liveAnalyzer.ts`, VLM `vlmClient.ts`,
  의미 임베딩 판정 `embeddingClient.ts`·`embeddingClassifier.ts`, `livePipeline.ts`,
  탐색 바·±5초·배속, 샘플 실시간 분석 토글, 화면 회전 버튼)
- 추가(2026-11-29): 공기계→다른 폰 원격 알림(`ntfy.sh`)과 `수신` 탭. 모드 탭이 5개
  (모의·샘플·파일·웹캠·수신)가 되었고, 분석 화면 위에 컴팩트 원격 알림 바가 늘 보인다.
  송신은 모드와 무관하게 판정 단계가 바뀔 때 자동, 수신은 `EventSource(.../sse)`.
- 추가(2026-11-30): ROI가 냄비 화면이 아닐 때 **`미탐지`** 상태. VLM 응답의 `pot_present`가
  false이면 5단계·임베딩 판정을 돌리지 않고 회색 중립 배지(`미탐지`/`냄비 화면 아님`)로 보여 주며,
  위험도 0·경보·원격 알림 없음. 휴리스틱은 화면이 거의 검은 경우만 미탐지다. 모의·샘플의 S0는 그대로 S0.
- 추가(2026-11-30): 상태 안내 음성을 브라우저 내장 TTS 대신 **미리 만든 자연스러운 여성 아나운서 톤
  mp3**(`public/audio/*.mp3`, `ko-KR-SunHiNeural`, `scripts/generate-speech.sh`로 재생성)로 재생한다.
  문구→파일 매핑은 `config.ts`의 `SPEECH.audio`에만 있고, 파일이 없거나 `play()`가 거부되면
  `speechSynthesis`로 넘어간다. iOS 잠금 해제는 같은 `Audio` 요소를 볼륨 0으로 한 번 재생한다.
- 이전(2026-11-30): **상태 변경 한국어 음성 안내**(`speechSynthesis`). 상단 `🔊 음성` 토글(기본 켜짐,
  localStorage `overflow-alarm:speech`), 설정 패널의 같은 토글·`음성 테스트`. S1~S4 문구는
  `config.ts`의 `SPEECH`에만 있고, S0·미탐지는 무음(위험→S0 복귀만 한 마디). 탐색 중 연속 발화 방지
  (0.7초 settle, 5초 최소 간격, S3·S4 예외), 새 발화 전 `cancel()`. 수신 탭도 같은 문구를 읽는다.
- 추가(2026-12-01): **기준 프레임(조리 시작 정상 상태) 비교**로 탄화(S4) 오탐을 막는다. 실시간 분석을
  시작하면 첫 ROI 프레임을 `LivePipeline`의 기준으로 잡아 두고, VLM에 현재 프레임과 **두 장**으로 보낸다
  (Image 1 = 기준, Image 2 = 현재). `VLM_PROMPT`가 "기준에 이미 있던 그을음·코팅·무쇠는 탄화가 아니고, S4는
  기준 대비 물이 졸아 드러남 + 새 검은 변화/연기가 함께 있을 때만"이라고 밝히며, `pot_present`는 현재 프레임만
  본다. 화면의 `기준 다시 잡기` 버튼과 작은 썸네일(`VideoCanvas`), `resetBaseline()`·`onBaseline`이 기준을 새로
  잡고, 첫 응답이 `pot_present=false`면 첫 `true` 프레임으로 한 번 다시 잡는다. 기준 비교 중일 때만
  `applyBaselineS4Guard`(연기 없음 + 바닥 정상인 S4 → S2)를 적용한다. 기준이 없으면 예전처럼 한 장 판정.
- 추가(2026-12-01): **임베딩 S4 오분류 차단·기준 비교 캡션 금지·수신 판정 출처**. ① VLM이 `smoke.present=false`·
  `potBottom="normal"`·`state≠S4`로 적은 응답에서는 `classifyCaption`의 `exclude`로 S4를 후보에서 빼고 남은
  상태로 다시 판정한다(`livePipeline.ungroundedS4`). 연기·바닥 검어짐이 있으면 그대로 S4. ② `VLM_PROMPT`는
  캡션에 기준 프레임과 견주는 말(`기준과 비슷하다`·`기준 대비`·`변화 없음`)을 쓰지 않게 하고, 액체 종류와 기포·
  거품·수증기·연기·바닥 상태를 항상 적게 한다. ③ `PROTOTYPES` S0 문장이 물뿐 아니라 크림·국물 같은 액체를
  덮는다. ④ 원격 알림 첫 줄에 선택 토큰 `판정 VLM + 임베딩`/`판정 VLM`/`판정 휴리스틱`을 붙이고(모의 판정은
  생략), 수신 탭이 `판정 출처` 배지로 보여 준다(`ReceivedAlert.judgeSource`, 옛 본문은 배지 없음).
- 추가(2026-12-01): **원격 알림에 단계 변화 캡처 썸네일**. 단계가 실제로 바뀐 알림에만, 그 순간 화면의 ROI
  크롭을 canvas로 240px 이하 WebP/JPEG로 줄여 본문 마지막 줄 `img:data:image/...`로 붙인다(`src/lib/alertImage.ts`).
  ntfy.sh는 본문 4KB 초과 시 글자를 버리고 파일 첨부로 바꾸므로(4,317B 실측 → `You received a file: attachment.txt`),
  머리줄·캡션을 뺀 남은 바이트 안에 들어가는 크기만 쓴다(`alertImageBudget`). 이미지 붙은 전송이 실패하면 텍스트만
  한 번 더 보낸다. 수신 탭은 `ReceivedAlert.imageUrl`로 상세 카드(240px)와 기록 줄 썸네일에 보여 주고, 이미지가
  없는 옛 본문·테스트 메시지는 예전처럼 표시한다.
- 추가(2026-12-01): **VLM 첫 응답 전 휴리스틱 미표시**. 키가 있는데 아직 VLM 응답도 실패도 없으면(`lastVlm===null
  && !vlmFailed`) `onEntry`를 부르지 않고, VLM 실패 뒤에만 휴리스틱 폴백을 내보낸다(재성공 시 해제). 화면은 배지
  `VLM 응답 대기`·문구 "VLM 첫 응답을 기다리는 중입니다…"로 대기 상태를 알린다.
- 추가(2026-12-01): **03_overflow 샘플을 실제 끓어 넘치는 영상으로 교체**, **파일 탭 전환 시 화면 까맣게 초기화**
  (`videoSrc`가 null이고 `srcObject`가 없으면 `pause()` → `removeAttribute("src")` → `load()`, `videoReady`·
  `intrinsic` 초기화).
- 다음: 4단계 위험 알림 오버레이, 5단계 내보내기, 판정 확률 스무딩

## 파일 지도

```
src/app/page.tsx          단일 화면 (좌:우 = 3:2)
src/app/layout.tsx        메타데이터·전역 스타일
src/components/           TopBar, ModeSwitch, VideoCanvas, StateBadge, RiskChart,
                          CaptionLog, SettingsPanel, StateIcon, RemoteAlertBar, RemoteReceiver
src/lib/remoteAlert.ts    방 코드·수신 링크·localStorage 설정, 단계 변경 감지, 본문 형식/파싱(판정 출처 포함)
src/lib/adapters/remoteAlert.ts  ntfy.sh 게시(POST)·구독(SSE) 실제 구현 + 테스트용 mock
src/lib/useRemoteAlertSender.ts  판정 단계가 바뀔 때 원격 알림을 보내는 훅
src/lib/alertSound.ts     수신 경고음(Web Audio, iOS 클릭 잠금 해제)
src/lib/speech.ts         상태 변경 한국어 음성 안내(speechSynthesis, 문구 선택·겹침 방지·no-op)
src/lib/useSpeechAnnouncer.ts  판정 단계가 바뀔 때 음성 안내를 읽는 훅(탐색 중 연속 발화 방지)
src/lib/config.ts         임계값·프로토타입 문장·샘플 목록·ROI 기본값·모의 세션 정의
src/lib/types.ts          Caption, Evidence, Judgement, RiskPoint, SessionLog, RoiRect
src/lib/mockSession.ts    110초 모의 세션 데이터 생성기(실제 추론 아님)
src/lib/frame.ts          grabFrame(video, roi) + 5fps 샘플러
src/lib/liveAnalyzer.ts   오프라인 휴리스틱(프레임 차분·밝기·어두운 비율 → S0~S4 + 캡션)
src/lib/livePipeline.ts   설정한 분석 주기(기본 3초) 틱·같은 주기 VLM 호출·락·폴백, 임베딩 판정 결합, VLM 판정 유지, 로그 변환
src/lib/vlmClient.ts      OpenAI/Gemini 직접 호출, 응답 JSON 파싱, localStorage 설정
src/lib/embeddingClient.ts      임베딩 API 호출(text-embedding-3-small / text-embedding-004)
src/lib/embeddingClassifier.ts  코사인·softmax·판정 보류·프로토타입 임베딩 캐시
src/lib/roi.ts            정규화 ROI 이동·크기 조절·정규화
src/lib/videoLayout.ts    영상 칸 비율·회전 후 영상 사각형·포인터→영상 좌표 계산(순수 함수)
src/lib/evidence.ts       evidence 필드의 한국어 라벨
src/lib/potState.ts       미탐지 판정 도우미(isNoPot·확률 0·미탐지 캡션)
src/store/session.ts      zustand: 모드·ROI·로그·차트·설정
```

## 말할 때의 원칙

- 이 앱은 실시간으로 "판정"을 보여 준다. 모의·샘플 화면은 판정이 모의 데이터이고, 웹캠·파일은
  휴리스틱 또는 VLM 판정이다. 화면에서 어느 쪽인지(모의/휴리스틱/VLM)를 지우지 마라.
- 3Hz 초과 점멸, 색만으로 상태 구분, 측정하지 않은 수치 — 이 세 가지는 기능 추가보다 우선하는
  제약이다.
