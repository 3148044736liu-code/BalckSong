/// <reference types="next/image-types/global" />
"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { RiMoonLine, RiSunLine } from "@remixicon/react";
import { flushSync } from "react-dom";
import { Button } from "@/components/base/buttons/button";
import { LoginForm } from "./login-form";

import symbol from "../../public/brand/liao-symbol.svg";
import lettering from "../../public/brand/liao-lettering.svg";
import fish from "../../public/brand/yuduoduo.webp";

type Appearance = "system" | "light" | "dark";
const appearanceKey = "liaoyiliao.appearance";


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

export function AppearancePicker({ fromBottomLeft = false }: { fromBottomLeft?: boolean }) {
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
    const x = fromBottomLeft ? 0 : bounds.left + bounds.width / 2;
    const y = fromBottomLeft ? innerHeight : bounds.top + bounds.height / 2;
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
  return <div className="liao-app" tabIndex={-1}>{children}</div>;
}

type MerchantLoginProps = {
  openDesk: () => Promise<boolean>;
  entryError: string;
  expand: boolean;
  departing: boolean;
  onDeparted: () => void;
};

export function MerchantLogin({openDesk, entryError, expand, departing, onDeparted}: MerchantLoginProps) {
  const entry = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expand) entry.current?.focus({ preventScroll: true });
  }, [expand]);
  useLayoutEffect(() => {
    if (!departing || !entry.current) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches || document.hidden || !entry.current.animate) {
      onDeparted();
      return;
    }
    const slide = entry.current.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(100%)" }],
      { id: "merchant-login-slide", duration: 480, easing: "cubic-bezier(.55,.04,.28,1)", fill: "both" },
    );
    slide.onfinish = onDeparted;
    const finish = () => slide.finish();
    motion.addEventListener("change", finish);
    return () => {
      motion.removeEventListener("change", finish);
      slide.onfinish = null;
      slide.cancel();
    };
  }, [departing, onDeparted]);
  return <div className="liao-entry" ref={entry} tabIndex={-1} inert={departing}
    data-departing={departing || undefined} data-expand={expand || undefined}>
    <header className="liao-entry-head"><ProductLogo /><AppearancePicker /></header>
    <main className="liao-entry-main">
      <section className="liao-entry-copy">
        <h1>聊一寮 AI直播助手</h1>
        <LoginForm openDesk={openDesk} entryError={entryError} />
      </section>
      <figure className="liao-greeting">
        <div className="greeting-orbit"><img src={fish.src} width={fish.width} height={fish.height} alt="戴草帽的鱼多多挥手问好" /></div>
        <figcaption>你好呀，我是鱼多多。</figcaption>
      </figure>
    </main>
    <div className="entry-shore" aria-hidden="true">
      <span className="shore-beacon" /><span className="shore-swell" /><span className="shore-wave" />
    </div>
  </div>;
}
