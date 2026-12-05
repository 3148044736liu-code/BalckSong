import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { time, type Entry, type Workspace } from "@/lib/workspace";
import { Avatar } from "@/components/base/avatar/avatar";
import fishAvatar from "../../public/brand/yuduoduo.webp";
import styles from "./live-chat-feed.module.css";

const staffLabels = { assistant: "AI 助手", host: "主播", staff: "工作人员" };
type ChatRow =
  | { id: string; role: "viewer"; index: number }
  | { id: string; role: keyof typeof staffLabels; event: Entry };

export function isStaffChat(event: Entry) {
  return event.kind === "staff_chat" &&
    typeof event.payload?.content === "string" && event.payload.content.trim().length > 0;
}

function timestamp(event: Entry) {
  return Number.isFinite(Date.parse(event.occurred)) ? event.occurred : event.received;
}

export function chatClock(event: Entry) {
  const value = timestamp(event);
  if (!Number.isFinite(Date.parse(value))) return "—";
  return value === event.occurred ? time(value) : "接收 " + time(value);
}

function sequence(event: Entry) {
  const seq = "seq" in event ? event.seq : undefined;
  if (typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0) return BigInt(seq);
  if (typeof seq === "string" && /^\d+$/.test(seq)) return BigInt(seq);
  return null;
}

function avatarSource(value?: string) {
  // The collector permits these image hosts. Preserve signed query strings verbatim.
  if (typeof value !== "string" || value.length > 2048 ||
      !/^https:\/\/p[0-9]+(?:-[a-z0-9]+)*\.(?:douyinpic|douyincdn|byteimg|byteacctimg)\.com(?::443)?\//i.test(value) ||
      /[\s\u0000-\u001f\u007f-\u009f\\#<>"]/.test(value)) return undefined;
  try {
    if (new URL(value).pathname !== "/" && new TextEncoder().encode(value).length <= 2048) return value;
  } catch { /* Older entries can lack a usable photo. */ }
  return undefined;
}

export function ChatAvatar({ nickname, avatarUrl, role = "viewer" }: {
  nickname: string; avatarUrl?: string; role?: "viewer" | keyof typeof staffLabels;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = avatarSource(avatarUrl) ?? (role === "assistant" ? fishAvatar.src : undefined);
  const initial = Array.from(nickname.trim())[0] ?? (role === "viewer" ? "观" : staffLabels[role][0]);
  return <Avatar size="md" color={role === "viewer" ? "neutral" : "blue"} aria-hidden="true"
    initials={initial} src={src === failed ? undefined : src}
    onErrorCapture={e => {
      if (e.target instanceof HTMLImageElement) setFailed(e.target.getAttribute("src"));
    }} />;
}

const receiptLabels: Record<string, string> = {
  submitted: "已提交到公屏", queued: "等待提交", inflight: "正在提交", unknown: "提交结果待核实",
  failed: "未提交", expired: "提交已超时", cancelled: "提交已取消",
};

export function AnswerDot({ answered, delivery, ignored }: {
  answered: boolean; delivery?: string; ignored?: boolean;
}) {
  const response = answered ? "已回答" : delivery === "submitted" ? "待确认回答" : "未回答";
  const label = [delivery && receiptLabels[delivery], response, ignored && "已忽略"].filter(Boolean).join("，");
  return <span className={styles.answerDot} role="img" aria-label={label} title={label}
    data-answered={answered} data-submitted={delivery === "submitted" || undefined} />;
}

function publicRows(events: Entry[], messages: Entry[]) {
  const viewerIndex = new Map(messages.map((message, index) => [message.event_id, index]));
  const rows = new Map<string, { row: ChatRow; at: number; seq: bigint | null }>();
  for (const event of events) {
    const id = event.event_id;
    let row: ChatRow;
    if (event.kind === "chat") {
      const index = viewerIndex.get(id);
      if (index === undefined) continue;
      row = { id, role: "viewer", index };
    } else if (isStaffChat(event)) {
      const role = "participantRole" in event.payload ? event.payload.participantRole : undefined;
      row = { id, role: role === "host" || role === "assistant" ? role : "staff", event };
    } else {
      continue;
    }
    const at = Date.parse(timestamp(event));
    rows.set(id, { row, at: Number.isFinite(at) ? at : -Infinity, seq: sequence(event) });
  }
  // seq is a PostgreSQL bigint. Give equal-time legacy rows without seq a stable ID order.
  return Array.from(rows.values()).sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? -1 : 1;
    if (a.seq !== b.seq) {
      if (a.seq === null) return 1;
      if (b.seq === null) return -1;
      return a.seq < b.seq ? -1 : 1;
    }
    if (a.row.id === b.row.id) return 0;
    return a.row.id < b.row.id ? -1 : 1;
  }).map(entry => entry.row);
}

export function LiveChatFeed({ w, showAll, byPriority, indices, empty, children }: {
  w?: Workspace;
  showAll: boolean;
  byPriority: boolean;
  indices: number[];
  empty: string;
  children: (viewerIndex: number) => ReactNode;
}) {
  const events = w?.data.events;
  const messages = w?.messages;
  const timeline = useMemo(
    () => events && messages ? publicRows(events, messages) : undefined,
    [events, messages],
  );
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const seen = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    if (!timeline) return;
    // The feed is keyed by session. Its first snapshot is history.
    if (!seen.current) {
      seen.current = new Set(timeline.map(row => row.id));
      return;
    }
    const arrivals = new Set<string>();
    for (const { id } of timeline) {
      if (!seen.current.has(id)) {
        seen.current.add(id);
        arrivals.add(id);
      }
    }
    // Record hidden arrivals too, so changing filters or panes never replays them.
    if (!arrivals.size || !list.current?.getClientRects().length ||
        !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    for (const item of list.current.children) {
      if (!(item instanceof HTMLElement) || !arrivals.has(item.dataset.eventId ?? "")) continue;
      const offset = item.dataset.participantRole === "viewer" ? -14 : 14;
      item.animate([
        { transform: `translateX(${offset}px)`, opacity: 0.45 },
        { transform: "translateX(0)", opacity: 1 },
      ], { duration: 180, easing: "ease-out" });
    }
  }, [timeline]);

  let rows: ChatRow[];
  if (timeline && !byPriority) {
    const visible = new Set(indices);
    rows = showAll ? timeline : timeline.filter(row => row.role === "viewer" && visible.has(row.index));
  } else {
    rows = indices.map(index => ({ id: messages?.[index].event_id ?? String(index), role: "viewer", index }));
  }
  useLayoutEffect(() => {
    const el = list.current;
    if (showAll && following.current && el?.clientHeight) el.scrollTop = el.scrollHeight;
  }, [rows, showAll]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !showAll) return;
    const observer = new ResizeObserver(() => {
      if (following.current && el.clientHeight) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [showAll]);
  return (
    <ol ref={list} className={`messages ${styles.feed}`} aria-label="公屏消息"
      onScroll={e => {
        const el = e.currentTarget;
        if (showAll && el.clientHeight) following.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
      }}>
      {rows.map(row => row.role === "viewer" ? (
        <li key={row.id} data-event-id={row.id} data-participant-role="viewer" className={styles.viewer}>
          {children(row.index)}
        </li>
      ) : (
        <li key={row.id} data-event-id={row.id} data-participant-role={row.role} className={styles.staff}>
          <div className={styles.byline}>
            <strong className={styles.badge}>{staffLabels[row.role]}</strong>
            {typeof row.event.payload.nickname === "string" && <span>{row.event.payload.nickname}</span>}
            <time dateTime={timestamp(row.event)}>{chatClock(row.event)}</time>
            <ChatAvatar role={row.role} nickname={row.event.payload.nickname || ""} avatarUrl={row.event.payload.avatarUrl} />
          </div>
          <p>{row.event.payload.content}</p>
        </li>
      ))}
      {!rows.length && <li>{empty}</li>}
    </ol>
  );
}
