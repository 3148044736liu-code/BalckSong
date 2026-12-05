import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@/styles/globals.css";
import "@/styles/tide.css";
import "@/styles/workspace.css";
import "@/styles/postlive.css";
import "@/styles/library.css";
import "@/styles/library-qa.css";

export const metadata: Metadata = {
  title: "潮汐副播 · 荣山寮",
  description: "海边营地直播运营工作台（模拟演示）",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
