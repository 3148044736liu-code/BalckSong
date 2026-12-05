import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { RiArrowLeftSLine, RiArrowRightSLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";

export const LargeReply = createContext(false);

export function ReplyReader({ text }: { text: string }) {
  const large = useContext(LargeReply);
  const viewport = useRef<HTMLDivElement>(null);
  const page = useRef(0);
  const [position, setPosition] = useState({ index: 0, total: 1 });

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // CSS columns keep whole lines together at the actual font and panel size.
    function measure() {
      if (!el || !el.clientWidth || !el.clientHeight) return;
      const total = Math.max(1, Math.round(el.scrollWidth / el.clientWidth));
      page.current = Math.min(page.current, total - 1);
      el.scrollLeft = page.current * el.clientWidth;
      setPosition(previous => previous.index === page.current && previous.total === total
        ? previous : { index: page.current, total });
    }
    page.current = 0;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [text, large]);

  function turn(step: number) {
    const el = viewport.current;
    if (!el) return;
    page.current = Math.max(0, Math.min(position.total - 1, page.current + step));
    el.scrollLeft = page.current * el.clientWidth;
    setPosition({ index: page.current, total: position.total });
  }
  return <div className="reply-reader">
    <div ref={viewport} className="reply-leaf"><blockquote className="reply-copy" aria-live="polite">{text}</blockquote></div>
    {position.total > 1 && <div className="reply-pagination" role="group" aria-label="口播翻页">
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiArrowLeftSLine}
        aria-label="上一页口播" disabled={position.index === 0} onClick={() => turn(-1)} />
      <small aria-live="polite">{position.index + 1} / {position.total}</small>
      <Button variant="ghost" size="small" iconOnly leadingIcon={RiArrowRightSLine}
        aria-label="下一页口播" disabled={position.index + 1 === position.total} onClick={() => turn(1)} />
    </div>}
  </div>;
}
