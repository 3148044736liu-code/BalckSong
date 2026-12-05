/// <reference types="next/image-types/global" />
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RiArrowRightLine, RiComputerLine, RiContrast2Line } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { appPath } from "@/lib/app-path";

import symbol from "../../public/brand/liao-symbol.svg";
import lettering from "../../public/brand/liao-lettering.svg";
import fish from "../../public/brand/yuduoduo.webp";

type Appearance = "system" | "light" | "dark";
const appearanceKey = "liaoyiliao.appearance";
const admissionKey = appPath("/entry-seen");

export function ProductLogo() {
  const ink = "url(" + lettering.src + ")";
  return (
    <span className="liao-logo" role="img" aria-label="聊一寮 · AI直播助手">
      <img className="liao-logo-symbol" src={symbol.src} width={224} height={214} alt="" />
      <span className="liao-logo-copy" aria-hidden="true">
        <span className="liao-logo-type" style={{ maskImage: ink, WebkitMaskImage: ink }} />
        <span className="liao-logo-caption">AI直播助手</span>
      </span>
    </span>
  );
}

export function AppearancePicker() {
  const [mode, setMode] = useState<Appearance>("system");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(appearanceKey);
      if (saved === "light" || saved === "dark") setMode(saved);
    } catch {}
  }, []);
  function change(value: Appearance) {
    setMode(value);
    try { localStorage.setItem(appearanceKey, value); } catch {}
    document.documentElement.dataset.appearance = value;
    document.documentElement.classList.toggle("dark",
      value === "dark" || (value === "system" && matchMedia("(prefers-color-scheme: dark)").matches));
  }
  return <label className="liao-appearance" title="界面外观">
    <RiContrast2Line size={16} aria-hidden="true" />
    <select value={mode} aria-label="界面外观" onChange={e => change(e.target.value as Appearance)}>
      <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">暗色</option>
    </select>
  </label>;
}

export function BrandEntry({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"initial" | "welcome" | "leaving" | "workspace">("initial");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const content = useRef<HTMLDivElement>(null);
  const entered = useRef(false);
  useEffect(() => {
    let seen = false;
    try { seen = sessionStorage.getItem(admissionKey) === "1"; } catch {}
    const openForecast = new URLSearchParams(window.location.search).get("view") === "forecast";
    setState(seen || openForecast || window.location.hash.startsWith("#device=") || window.location.hash === "#postlive" ? "workspace" : "welcome");
    const media = matchMedia("(prefers-color-scheme: dark)");
    const synchronize = () => {
      if (document.documentElement.dataset.appearance === "system")
        document.documentElement.classList.toggle("dark", media.matches);
    };
    media.addEventListener("change", synchronize);
    return () => { media.removeEventListener("change", synchronize); clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    if (state === "workspace" && entered.current) content.current?.focus({ preventScroll: true });
  }, [state]);
  function enter() {
    if (state !== "welcome") return;
    entered.current = true;
    setState("leaving");
    const finish = () => {
      try { sessionStorage.setItem(admissionKey, "1"); } catch {}
      setState("workspace");
    };
    timer.current = setTimeout(finish, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420);
  }
  if (state === "initial") return null;
  if (state === "workspace") return <div className="liao-app" ref={content} tabIndex={-1}>
    <img aria-hidden="true" className="liao-watermark" src={fish.src} width={fish.width} height={fish.height} alt="" />{children}
  </div>;
  return <div className="liao-entry" data-leaving={state === "leaving"}>
    <header className="liao-entry-head"><ProductLogo /><AppearancePicker /></header>
    <main className="liao-entry-main">
      <section className="liao-entry-copy">
        <h1>商家工作台</h1>
        <div className="liao-device"><RiComputerLine size={18} /><span>使用此浏览器的商户工作区</span></div>
        <Button onClick={enter} disabled={state !== "welcome"} trailingIcon={RiArrowRightLine}>进入工作台</Button>
      </section>
      <figure className="liao-greeting"><img src={fish.src} width={fish.width} height={fish.height} alt="戴草帽的鱼多多挥手问好" />
        <figcaption>你好呀，我是鱼多多。</figcaption>
      </figure>
    </main>
  </div>;
}
