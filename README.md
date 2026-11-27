# 끓어 넘침 알리미 (overflow-alarm)

DGIST 컴퓨터비전 기말발표 「소리 없는 주방의 끓어 넘침 알리미」 데모 웹앱.
카메라가 냄비의 끓는 상태를 **문장으로 설명(캡셔닝)**하고, 그 문장을 **의미 임베딩 공간에서
4단계로 판정**하는 구조를 목표로 한다. 이 저장소는 그중 **1~2단계**까지다.

## 실행

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # 프로덕션 빌드 확인
npm run lint       # ESLint
npm test           # vitest (모의 세션·ROI·화면 부품 29개)
```

`.env.local`은 3단계(VLM 연결)에서 필요하다. 형식은 `.env.local.example` 참고.

## 지금 되는 것 (1~2단계)

- 단일 화면 레이아웃: 상단 바(제목·모드 전환·상태 배지·설정) + 좌(영상 3) : 우(판정 2)
- 모의 세션: 90초(0~25 S0 → 25~45 S1 → 45~70 S2 → 70~85 S3 → 85~90 S2), 1초마다 로그·차트 갱신
- 상태 배지: 색 + 서로 다른 아이콘 + 텍스트 3중 표기, 신뢰도, 판정 보류 자리
- 위험도 차트: Recharts, y 0~100, 기준선 주의 60 / 위험 85, 최근 60초
- 캡션 로그: 최근 20건(최신순), 행을 누르면 evidence 근거 필드 펼침
- 영상 입력 3모드
  - 샘플: `public/samples/` 의 mp4 목록(00_calm, 01_bubbles, 02_rolling, 03_overflow,
    90_false_hand, 91_false_light)
  - 파일: 로컬 영상 선택(objectURL, 해제 처리)
  - 웹캠: `getUserMedia({ video: { width: 1280, height: 720 } })`, 권한 거부·미지원·비HTTPS
    안내 후 파일 모드 유도
- ROI: 정규화 좌표(0~1)로 저장, 기본 중앙 60%×60%, 드래그/모서리 핸들/키보드(방향키·Shift),
  ROI 바깥 반투명 어둡게, `ROI 초기화`
- 프레임 샘플링: 장변 640px 리사이즈 → 5fps → ROI만 잘라 장변 512px JPEG(quality 0.8),
  우측 하단 64px 미리보기
- 설정 패널: 주의/위험 기준선, 샘플링 fps, 차트 구간, ROI·모의 세션 리셋

## 아직 안 되는 것 (3단계 이후)

- 모션 게이트(`motion.ts`)와 VLM 캡셔닝(`adapters/vlm.ts`, `src/app/api/caption/route.ts`)
- 임베딩 판정(`adapters/embed.ts`, `risk.ts`)과 히스테리시스
- 위험 알림 오버레이(4단계), 세션 JSON/CSV 내보내기·오프라인 재생(5단계)

## 수치에 대한 약속

화면·주석·문서 어디에도 **측정하지 않은 성능 수치(정확도·지연·오탐률)를 쓰지 않는다.**
1~2단계 화면의 위험도·신뢰도·지연은 모두 모의 값이며, 화면에 "모의"로 표기한다.
임계값·프로토타입 문장은 `src/lib/config.ts`에서만 바꾼다.

## 배포 (GitHub Pages)

- 주소: <https://kkaeruk.github.io/overflow-alarm/> (HTTPS)
- 이 저장소는 `gh-pages` 브랜치의 정적 빌드 결과를 GitHub Pages(`Deploy from a branch` · `gh-pages` / root)로 서비스한다.
  `main` 브랜치에는 소스만 두고, 빌드 산출물(`out/`)은 커밋하지 않는다.
- 서브패스(`/overflow-alarm`) 배포라 빌드할 때 두 환경변수를 준다.

```bash
GITHUB_PAGES=true NEXT_PUBLIC_BASE_PATH=/overflow-alarm npm run build
# out/ 내용을 gh-pages 브랜치 루트로 올리고 .nojekyll 을 함께 둔다
```

- `next.config.ts`는 `GITHUB_PAGES=true`일 때만 `basePath`·`assetPrefix`를 `/overflow-alarm`으로 잡고,
  `public/` 자산 경로는 `src/lib/config.ts`의 `publicAssetPath()`가 `NEXT_PUBLIC_BASE_PATH`를 앞에 붙인다.
  로컬 `npm run dev` 에서는 둘 다 비어 있어 `http://localhost:3000` 그대로 동작한다.

## 샘플 영상 넣는 법

`public/samples/` 에 아래 파일명으로 넣는다(설계서 §6.2, 720p H.264, 무음).

```
00_calm.mp4        15초  잔잔
01_bubbles.mp4     20초  잔기포
02_rolling.mp4     20초  팔팔 끓음
03_overflow.mp4    40초  4단계 전체(발표 본편)
90_false_hand.mp4  10초  오탐 비교(손)
91_false_light.mp4 10초  오탐 비교(조명)
```

파일이 없으면 앱이 "샘플 영상 파일이 아직 없습니다" 안내를 띄우고, 다른 모드는 그대로 쓸 수 있다.
