import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Stock Overflow — 실시간 냄비 상태 알리미",
  description:
    "카메라가 냄비의 끓는 상태를 문장으로 읽고 의미로 판정하는 웹앱. 웹캠·파일 실시간 분석(휴리스틱 + 선택 VLM) 데모.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="antialiased">{children}</body>
    </html>
  );
}
