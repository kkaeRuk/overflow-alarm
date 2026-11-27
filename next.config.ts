import type { NextConfig } from "next";

// GitHub Pages는 저장소 이름 하위 경로(/overflow-alarm)에서 서비스되므로,
// 배포 빌드에서는 basePath·assetPrefix를 그 경로로 맞춘다.
// 로컬 개발(npm run dev)·일반 빌드에서는 비워 둔다.
const onGithubPages = process.env.GITHUB_PAGES === "true";
const basePath = onGithubPages
  ? (process.env.NEXT_PUBLIC_BASE_PATH || "/overflow-alarm")
  : undefined;

const nextConfig: NextConfig = {
  // 1~2단계는 서버 기능 없이 브라우저에서 도는 화면이라 정적 내보내기로 배포한다.
  output: "export",
  images: { unoptimized: true },
  basePath,
  assetPrefix: basePath ? `${basePath}/` : undefined,
  // 3단계에서 /api/caption 라우트가 VLM을 호출할 때 서버 전용 환경변수를 읽는다.
};

export default nextConfig;
