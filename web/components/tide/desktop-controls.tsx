import { useId, useState } from "react";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Button } from "@/components/base/buttons/button";
import { type Entry, type Workspace } from "@/lib/workspace";

import { reasonText } from "./connection-strip";
const maxPublicCharacters = 50;
const states: Record<string, string> = {
  queued: "等待采集电脑",
  inflight: "正在提交",
  submitted: "已在抖音页面提交",
  unknown: "待核实，请查看直播间公屏",
  failed: "未提交，请检查副播账号或输入框",
  expired: "已超时，未提交",
  cancelled: "已取消",
};
export function DesktopReply({
  w,
  event,
  suggestion,
}: {
  w: Workspace;
  event: Entry;
  suggestion: string;
}) {
  const [draft, edit] = useState<string | null>(null);
  const body = draft ?? ([...suggestion.trim()].length <= maxPublicCharacters ? suggestion : "这个问题我帮您核对一下，确认后回复。"),
    text = body.trim(),
    count = [...text].length;
  const retry =
    !!event.delivery &&
    ["failed", "expired", "cancelled"].includes(event.delivery);
  const editable = !event.delivery || retry;
  const reason = !count
    ? "请输入回复内容"
    : count > maxPublicCharacters
      ? "超出 " + (count - maxPublicCharacters) + " 个字符，请精简后发送"
      : /[\u0000-\u001f\u007f]/u.test(text)
        ? "请改为单行回复"
        : w.refreshFailed
          ? "状态刷新中断，请恢复连接"
          : !w.data.senderReady
            ? reasonText(
                w.data.connection?.reason === "ready"
                  ? "sender_unready"
                  : w.data.connection?.reason,
              )
            : "";
  return (
    <div className="reply-compose">
      {editable && !event.answered && w.session?.autoReplyMode !== "off" && event.payload.autoReplyHint && (
        <small className="send-hint">需主播确认 · {event.payload.autoReplyHint}</small>
      )}
      {event.delivery && (
        <p role="status">
          {event.delivery_mode === "auto" ? "自动回复" : "手动回复"} ·{" "}
          {states[event.delivery] ?? event.delivery}
          {event.delivery_mode === "auto" && event.payload.publicReplyParts && (
            <> · 第 {(event.payload.publicReplyPart ?? 0) + 1}/{event.payload.publicReplyParts.length} 段</>
          )}
          {event.delivery === "failed" && !event.delivery_reason && "。采集端未返回具体原因，请在采集窗口检查登录、发言提示和草稿。"}
          {event.delivery_reason && event.delivery !== "submitted" && (
            <>。{reasonText(event.delivery_reason)}</>
          )}
        </p>
      )}
      {editable && (
        <>
          <label>
            发往公屏的回复
            <textarea
              rows={2}
              aria-label="公屏回复内容"
              value={body}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {count > maxPublicCharacters &&
            event.payload.brief &&
            [...event.payload.brief.trim()].length <= maxPublicCharacters && (
              <Button
                size="small"
                variant="secondary"
                onClick={() => edit(event.payload.brief ?? "")}
              >
                使用简短建议
              </Button>
            )}
          <div className="reply-actions">
            <small className="send-hint">
              {reason || "由采集电脑的副播账号提交"} · {count}/{maxPublicCharacters}
            </small>
            <Button
              disabled={w.busy || !!reason}
              onClick={() =>
                w.act("sendReply", {
                  session: w.session?.id,
                  event: event.event_id,
                  text,
                })
              }
            >
              {retry ? "重试发送" : "确认发送"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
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
