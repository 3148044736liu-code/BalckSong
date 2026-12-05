import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { type Entry, type Workspace } from "@/lib/workspace";

import { reasonText } from "./connection-strip";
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
  const body = draft ?? suggestion ?? "",
    text = body.trim(),
    count = [...text].length;
  const retry =
    !!event.delivery &&
    ["failed", "expired", "cancelled"].includes(event.delivery);
  const editable = !event.delivery || retry;
  const reason = !count
    ? "请输入回复内容"
    : count > 80
      ? "超出 " + (count - 80) + " 字，请精简回复"
      : /[\r\n\t]/.test(text)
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
      {event.delivery && (
        <p role="status">
          {event.delivery_mode === "auto" ? "自动回复" : "手动回复"} ·{" "}
          {states[event.delivery] ?? event.delivery}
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
          {count > 80 &&
            event.payload.brief &&
            [...event.payload.brief].length <= 80 && (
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
              {reason || "由采集电脑的副播账号提交"} · {count}/80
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
export function AutoReply({ w }: { w: Workspace }) {
  return (
    <label
      className="reply-auto"
      title="仅对有唯一有效商家资料的门店地址、营业时间问题生效。"
    >
      <input
        type="checkbox"
        checked={!!w.session?.auto_replies}
        disabled={w.busy}
        onChange={(e) => w.act("setAutoReplies", { enabled: e.target.checked })}
      />
      自动回答地址与营业时间
    </label>
  );
}
