import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@/styles/globals.css";
import "@/styles/tide.css";
import "@/styles/workspace.css";
import "@/styles/postlive.css";
import "@/styles/library.css";
import "@/styles/library-qa.css";

import "@/styles/brand.css";
import "@/styles/merchant-login.css";
import "@/styles/room-connection.css";
import "@/styles/workspace-shell.css";
import "@/styles/live-viewport.css";
import "@/styles/live-desk.css";
import fish from "../public/brand/yuduoduo.webp";
import { BrandEntry } from "@/components/tide/brand";

export const metadata: Metadata = {
  title: "聊一寮 · AI直播助手",
  description: "AI直播助手",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <link rel="preload" as="image" href={fish.src} fetchPriority="high" />
        <script dangerouslySetInnerHTML={{ __html: "const r=document.documentElement;let m='system';try{const s=localStorage.getItem('liaoyiliao.appearance');if(s==='light'||s==='dark')m=s;}catch{}r.dataset.appearance=m;r.classList.toggle('dark',m==='dark'||(m==='system'&&matchMedia('(prefers-color-scheme: dark)').matches));" }} /></head>
      <body><BrandEntry>{children}</BrandEntry></body>
    </html>
  );
}
