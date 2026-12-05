/// <reference types="next/image-types/global" />
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RiArrowRightLine, RiComputerLine, RiMoonLine, RiSunLine } from "@remixicon/react";
import { flushSync } from "react-dom";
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
  const [dark, setDark] = useState(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
  );

  useEffect(() => {
    const root = document.documentElement;
    const media = matchMedia("(prefers-color-scheme: dark)");
    function synchronize() {
      if (root.dataset.appearance === "system") root.classList.toggle("dark", media.matches);
      setDark(root.classList.contains("dark"));
    }
    synchronize();
    media.addEventListener("change", synchronize);
    return () => media.removeEventListener("change", synchronize);
  }, []);

  function change(value: Appearance, button: HTMLButtonElement) {
    const root = document.documentElement;
    if (root.hasAttribute("data-theme-reveal")) return;
    const nextDark = value === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : value === "dark";
    function apply() {
      root.dataset.appearance = value;
      root.classList.toggle("dark", nextDark);
      try { localStorage.setItem(appearanceKey, value); } catch {}
      flushSync(() => setDark(nextDark));
    }
    if (nextDark === root.classList.contains("dark") || !document.startViewTransition ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) {
      apply();
      return;
    }

    const bounds = button.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))) + 1;
    root.style.setProperty("--theme-center", x + "px " + y + "px");
    root.style.setProperty("--theme-radius", radius + "px");
    root.setAttribute("data-theme-reveal", "");
    const clear = () => {
      root.removeAttribute("data-theme-reveal");
      root.style.removeProperty("--theme-center");
      root.style.removeProperty("--theme-radius");
    };
    try {
      const transition = document.startViewTransition(apply);
      void transition.finished.then(clear, clear);
    } catch {
      clear();
      apply();
    }
  }

  const action = dark ? "切换至浅色模式" : "切换至深色模式";
  return (
    <Button
      variant="ghost"
      iconOnly
      className="liao-appearance"
      leadingIcon={dark ? RiSunLine : RiMoonLine}
      aria-label={action}
      title={action + "（右键跟随系统）"}
      onClick={event => change(dark ? "light" : "dark", event.currentTarget)}
      onContextMenu={event => {
        event.preventDefault();
        change("system", event.currentTarget);
      }}
    />
  );
}

export function BrandEntry({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"initial" | "welcome" | "leaving" | "workspace">("initial");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const content = useRef<HTMLDivElement>(null);
  const entered = useRef(false);
  useEffect(() => {
    let seen = false;
    const fromDevice=/^#device=[a-f0-9]{48}$/.test(window.location.hash);
    try { if(fromDevice)localStorage.setItem(admissionKey,"1");
      seen = localStorage.getItem(admissionKey)==="1" || sessionStorage.getItem(admissionKey)==="1"; } catch {}
    const openForecast = new URLSearchParams(window.location.search).get("view") === "forecast";
    setState(fromDevice || seen || openForecast || window.location.hash === "#postlive" ? "workspace" : "welcome");
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (state === "workspace" && entered.current) content.current?.focus({ preventScroll: true });
  }, [state]);
  function enter() {
    if (state !== "welcome") return;
    entered.current = true;
    setState("leaving");
    const finish = () => {
      try { localStorage.setItem(admissionKey,"1");sessionStorage.setItem(admissionKey, "1"); } catch {}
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
