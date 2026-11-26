import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./style.css";

export const metadata: Metadata = {
  title: "厨房設計プランナー | Bakerization",
  description:
    "架空の三鷹ベーカリーで厨房配置・製造動線・設備費用を比較するデモ。",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
