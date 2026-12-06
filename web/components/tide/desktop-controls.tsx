import { useEffect, useId, useRef, useState } from "react";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Button } from "@/components/base/buttons/button";
import { type Entry, type Workspace } from "@/lib/workspace";

import { ReplyReader } from "./reply-reader";
import { reasonText } from "./connection-strip";
import { maxReplyLength, publicParts } from "@/lib/public-reply";
const states: Record<string, string> = {
  queued: "等待采集电脑",
  inflight: "正在提交",
  submitted: "已在抖音页面提交",
  unknown: "待核实，请查看直播间公屏",
  failed: "未提交，请检查副播账号或输入框",
  expired: "已超时，未提交",
  cancelled: "已取消",
};
export function DesktopReply({ w, event, suggestion, active }: {
  w: Workspace;
  event: Entry;
  suggestion: string;
  active: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState("");
  const [sending, setSending] = useState(false);
  const locked = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const retry = !!event.delivery && ["failed", "expired", "cancelled"].includes(event.delivery);
  const editable = !event.delivery || retry;
  const body = editable ? draft ?? suggestion : suggestion;
  const text = body.trim().replace(/(?:\r\n|[\r\n])+/gu, " ");
  const count = [...text].length;
  const parts = count <= maxReplyLength ? publicParts(text) : [];
  const plan = event.delivery_mode === "manual" ? event.payload.manualReplyParts : event.payload.publicReplyParts;
  const cursor = event.delivery_mode === "manual" ? event.payload.manualReplyPart : event.payload.publicReplyPart;
  const reason = !count ? "请输入回复内容"
    : count > maxReplyLength ? "整条回复最多280个字符，请精简后发送"
    : /[\u0000-\u001f\u007f]/u.test(text) ? "回复含无效字符，请编辑后发送"
    : w.refreshFailed ? "连接中断，正在刷新发送状态"
    : !parts.length ? "当前内容无法分段，请编辑后发送"
    : !w.data.senderReady ? reasonText(w.data.connection?.reason === "ready" ? "sender_unready" : w.data.connection?.reason)
    : "";
  const canSend = editable && !reason && !w.busy && !sending;
  async function send() {
    if (!canSend || locked.current) return;
    locked.current = true;
    setSending(true);
    try {
      if (await w.act("sendReply", { session: w.session?.id, event: event.event_id, text })) {
        setDraft(null);
        setEditing(false);
      }
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  useEffect(() => {
    if (!active) return;
    function onEnter(e: KeyboardEvent) {
      if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
          e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !panel.current?.getClientRects().length ||
          document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const target = e.target instanceof Element ? e.target : null;
      const control = target?.closest('input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="tab"], [role="radio"], [role="combobox"]');
      if (control && control !== editor.current && !control.matches('.chat button.message[aria-pressed="true"], [data-public-send]')) return;
      if (!canSend) return;
      e.preventDefault();
      if (!e.repeat) void send();
    }
    window.addEventListener("keydown", onEnter);
    return () => window.removeEventListener("keydown", onEnter);
  });
  useEffect(() => { setCopied(""); }, [text]);
  const pendingReview = !event.delivery && w.session?.autoReplyMode === "auto" &&
    ["queued", "running"].includes(event.payload.state ?? "");
  return <>
    <ReplyReader text={body || (event.payload.publicDecision === "skip" ? "助手已跳过，本条未发公屏。" : "正在等待回复建议")} />
    <div className="reply-compose" ref={panel} role="group" aria-label="公屏回复操作">
    {editing && editable && <label>公屏回复内容
      <textarea aria-label="公屏回复内容" ref={editor} autoFocus rows={2} value={body}
        onChange={e => setDraft(e.target.value)} />
    </label>}
    {editable && parts.length > 1 && <details><summary>分 {parts.length} 段发送 · 查看分段</summary>
      <ol>{parts.map((part,index) => <li key={index}>{part}</li>)}</ol>
    </details>}
    <div className="reply-actions">
      <small className="send-hint" role="status">
        {event.delivery && <>{event.delivery_mode === "auto" ? "自动回复" : "手动回复"} · {states[event.delivery] ?? event.delivery}
          {(plan?.length ?? 0) > 1 &&
            <> · 第 {(cursor ?? 0) + 1}/{plan?.length} 段</>}
          {event.delivery_reason && event.delivery !== "submitted" && <> · {reasonText(event.delivery_reason)}</>}
        </>}
        {editable && <>{event.delivery && " · "}{reason || (pendingReview ? "智能体正在判断是否自动回复" :
          event.payload.autoReplyHint && w.session?.autoReplyMode !== "off" ? event.payload.autoReplyHint : "回车发送")}
          {editing && <> · Shift + 回车换行 · {count}/{maxReplyLength}</>}</>}
      </small>
      <div className="public-reply-buttons">
        <Button size="small" variant="secondary" disabled={!text} onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopied("已复制"); }
          catch { setCopied("请选中文字复制"); }
        }}>{copied || "复制"}</Button>
        <Button size="small" variant="secondary" aria-expanded={editing && editable}
          disabled={!editable || sending} onClick={() => setEditing(value => !value)}>
          {editing ? "收起编辑" : "编辑"}
        </Button>
        <Button size="small" data-public-send aria-keyshortcuts="Enter" disabled={!canSend}
          onClick={() => void send()}>{sending ? "发送中" : "发送"}</Button>
      </div>
    </div>
  </div></>;
}
const replyModes = [
  { id: "auto", label: "完全自动", hint: "常见问题有依据就直接发送，含已核实的套餐和组合问答。资料不足时提醒主播。" },
  { id: "smart", label: "智能模式", hint: "明确的单项问题直接发送。涉及多项条件时，先由主播确认。" },
  { id: "off", label: "仅提示", hint: "自动回复已关闭。可编辑建议，再手动发送。" },
] as const;

export function AutoReply({ w }: { w: Workspace }) {
  const id = useId();
  const mode = w.session?.autoReplyMode ?? (w.session?.auto_replies ? "smart" : "off");
  return (
    <section className="reply-mode-settings" aria-labelledby={id}>
      <div className="reply-mode-row">
        <span className="reply-mode-label" id={id}>本场自动回复</span>
        <SegmentedControl
          aria-labelledby={id}
          aria-describedby={id + "-hint"}
          selectedKeys={[mode]}
          isDisabled={w.busy}
          onSelectionChange={keys => {
            const next = replyModes.find(item => keys.has(item.id));
            if (next && next.id !== mode) {
              void w.act("setAutoReplies", { session: w.session?.id, autoReplyMode: next.id });
            }
          }}
        >
          {replyModes.map(item => (
            <SegmentedControlItem key={item.id} id={item.id}>{item.label}</SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <small id={id + "-hint"} aria-live="polite">{replyModes.find(item => item.id === mode)?.hint}</small>
    </section>
  );
}
