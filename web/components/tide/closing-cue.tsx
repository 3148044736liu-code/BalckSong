import { useEffect, useRef, useState } from "react";
import { RiChatQuoteLine, RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { closingFor } from "@/lib/closing-lines";
import styles from "./closing-cue.module.css";

type Props = {
  seed: string;
  active: boolean;
  closing: boolean;
  busy?: boolean;
  onEnd?: () => Promise<boolean>;
};

export function ClosingCue({ seed, active, closing, busy, onEnd }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
  const [ending, setEnding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(false);
  const line = closingFor(seed);
  function open(end: boolean) {
    setEnding(end);
    setFailure(false);
    setCopy("idle");
    dialog.current?.showModal();
  }
  useEffect(() => {
    if (!active) dialog.current?.close();
    else if (closing && !dialog.current?.open) open(false);
  }, [active, closing, seed]);
  async function copyText() {
    try {
      await navigator.clipboard.writeText(line.text);
      setCopy("done");
    } catch {
      if (message.current) {
        const range = document.createRange();
        range.selectNodeContents(message.current);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }
      setCopy("manual");
    }
  }
  async function archive() {
    if (!onEnd || saving || busy) return;
    setSaving(true);
    try {
      if (await onEnd()) dialog.current?.close();
      else setFailure(true);
    } catch {
      setFailure(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      {closing && (
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiChatQuoteLine}
          onClick={() => open(false)}
        >
          结束话术
        </Button>
      )}
      {onEnd && (
        <Button
          size="small"
          variant="danger"
          disabled={busy}
          onClick={() => open(true)}
        >
          结束记录
        </Button>
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-label="直播结束话术"
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <div className={styles.body}>
          <header>
            <RiChatQuoteLine size={23} />
            <h2>直播结束话术</h2>
            <span>{line.title}</span>
          </header>
          <p className={styles.line} ref={message}>
            {line.text}
          </p>
          {ending && (
            <p className={styles.hint}>
              本场录入满 5 分钟会自动归档，不足 5 分钟按试播结束。抖音直播可继续进行。
            </p>
          )}
          {copy === "manual" && (
            <p role="status" className={styles.hint}>
              已选中话术，请按 Ctrl+C 复制。
            </p>
          )}
          {failure && <p role="alert">暂时无法结束记录，请检查当前场次后重试。</p>}
          <footer>
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => dialog.current?.close()}
            >
              返回直播
            </Button>
            <Button
              variant={ending ? "secondary" : "primary"}
              leadingIcon={copy === "done" ? RiCheckLine : RiFileCopyLine}
              onClick={() => void copyText()}
            >
              {copy === "done" ? "已复制" : "复制话术"}
            </Button>
            {ending && onEnd && (
              <Button variant="danger" disabled={saving || busy} onClick={() => void archive()}>
                {saving ? "正在结束…" : "确认结束记录"}
              </Button>
            )}
          </footer>
        </div>
      </dialog>
    </>
  );
}
