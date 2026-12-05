import type { ReactNode } from "react";
import { time, type Workspace } from "@/lib/workspace";
import { isStaffChat } from "./live-chat-feed";

function captureStatus(w: Workspace) {
  const session = w.session;
  if (!w.data.workspace) return w.error ? "工作区未连接" : "正在同步场次…";
  // An archive view carries historical events, even when another session is live.
  if (!session || session.ended) return w.active ? "有进行中的场次" : "未开播";
  if (session.mode !== "dyhub") return "记录中 · " + time(session.started);
  const streamState = w.data.events
    .slice()
    .reverse()
    .find(
      (event) => event.kind === "connection" || event.kind === "roomStatus",
    );
  const hasStaffChat = w.data.events.some(isStaffChat);
  const labels: Record<string, string> = {
    joining: "正在连接房间",
    offline: "已断开，重连次数已用完",
    error: "数据源异常",
    closed:
      w.messages.length || w.metrics.length || hasStaffChat
        ? "直播已结束或连接已关闭"
        : "暂未确认开播",
    stopped: "数据源已停止",
    reconnecting: "重连中",
    connecting: "连接中",
  };
  const status =
    labels[streamState?.payload.status ?? ""] ??
    (w.messages.some((m) => m.source === "dyhub")
      ? "已收到弹幕"
      : hasStaffChat
        ? "已收到工作人员公屏发言"
        : w.metrics.length
          ? "已收到在线人数，等待弹幕"
          : streamState?.payload.status === "live"
            ? "直播中，等待弹幕"
            : streamState?.payload.status === "connected"
              ? "通道已连接，等待房间数据"
              : "等待连接");
  return "潮汐采集 · " + status;
}

export function LiveStatusRow({ w, children }: { w: Workspace; children: ReactNode }) {
  return (
    <div className="live-status-wrap">
      <div className="live-status-line">
        <small className="session-state" role="status">{captureStatus(w)}</small>
        {children}
      </div>
    </div>
  );
}
