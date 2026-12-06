import { useLayoutEffect, useRef } from "react";

const surfaces = ".heading, .panel, .hero, .archive-select";
const rightColumn = ".tools, .review-grid > aside, .plan-grid > aside, .manager > :nth-child(2)";

export function useWorkspaceMotion(page: string) {
  const main = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
    const view = main.current?.querySelector<HTMLElement>("[data-workspace-page]:not([hidden])");
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    if (!view || preference.matches || typeof view.animate !== "function") return;

    // Only capture the panels visible at navigation time. A chat or recording update
    // must never restart an entrance, replace a panel, or move keyboard focus.
    const cards = Array.from(view.querySelectorAll<HTMLElement>(surfaces))
      .filter(card => !card.parentElement?.closest(surfaces) && card.getClientRects().length > 0)
      .map(card => ({ card, rect: card.getBoundingClientRect() }))
      .filter(({ rect }) => rect.top < innerHeight && rect.bottom > 0)
      .sort((a, b) => a.rect.top - b.rect.top);
    const animations: Animation[] = [];
    const narrow = matchMedia("(max-width: 840px)").matches;
    const width = document.documentElement.clientWidth;
    let lastTop = -Infinity;
    let row = -1;

    for (const { card, rect } of cards) {
      if (rect.top > lastTop + 6) {
        row++;
        lastTop = rect.top;
      }
      const side = !narrow && !!card.closest(rightColumn);
      const distance = Math.max(0, Math.min(26, width - rect.right - 2));
      const start = side ? `translateX(${distance}px)` : "translateY(-18px)";
      animations.push(card.animate(
        [{ opacity: 0.16, transform: start }, { opacity: 1, transform: "none" }],
        {
          id: side ? "liao-card-right" : "liao-card-down",
          duration: side ? 370 : 320,
          delay: Math.min(row, 3) * 44 + (side ? 40 : 0),
          easing: "cubic-bezier(.22,.78,.26,1)",
          fill: "backwards",
        },
      ));
    }
    const cancel = () => animations.forEach(animation => animation.cancel());
    preference.addEventListener("change", cancel);
    return () => {
      preference.removeEventListener("change", cancel);
      cancel();
    };
  }, [page]);

  return main;
}
