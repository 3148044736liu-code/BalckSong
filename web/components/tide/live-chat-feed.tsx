import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { time, type Entry, type Workspace } from "@/lib/workspace";
import styles from "./live-chat-feed.module.css";

const staffLabels = { assistant: "AI 助手", host: "主播", staff: "工作人员" };
type ChatRow =
  | { id: string; role: "viewer"; index: number }
  | { id: string; role: keyof typeof staffLabels; event: Entry };

export function isStaffChat(event: Entry) {
  return event.kind === "staff_chat" &&
    typeof event.payload?.content === "string" && event.payload.content.trim().length > 0;
}

function publicRows(events: Entry[], messages: Entry[]) {
  const viewerIndex = new Map(messages.map((message, index) => [message.event_id, index]));
  const rows = new Map<string, ChatRow>();
  for (const event of events) {
    const id = event.event_id;
    if (event.kind === "chat") {
      const index = viewerIndex.get(id);
      if (index !== undefined) rows.set(id, { id, role: "viewer", index });
    } else if (isStaffChat(event)) {
      const role = "participantRole" in event.payload ? event.payload.participantRole : undefined;
      rows.set(id, { id, role: role === "host" || role === "assistant" ? role : "staff", event });
    }
  }
  // Workspace snapshots arrive in server sequence order, including same-second posts.
  return Array.from(rows.values()).reverse();
}

export function LiveChatFeed({ w, showAll, indices, empty, children }: {
  w?: Workspace;
  showAll: boolean;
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

  const rows: ChatRow[] = showAll && timeline ? timeline : indices.map(index => ({
    id: messages?.[index].event_id ?? String(index), role: "viewer", index,
  }));
  return (
    <ol ref={list} className={`messages ${styles.feed}`} aria-label="公屏消息">
      {rows.map(row => row.role === "viewer" ? (
        <li key={row.id} data-event-id={row.id} data-participant-role="viewer" className={styles.viewer}>
          {children(row.index)}
        </li>
      ) : (
        <li key={row.id} data-event-id={row.id} data-participant-role={row.role} className={styles.staff}>
          <div className={styles.byline}>
            <strong className={styles.badge}>{staffLabels[row.role]}</strong>
            {typeof row.event.payload.nickname === "string" && <span>{row.event.payload.nickname}</span>}
            <time dateTime={row.event.occurred}>{time(row.event.occurred)}</time>
          </div>
          <p>{row.event.payload.content}</p>
        </li>
      ))}
      {!rows.length && <li>{empty}</li>}
    </ol>
  );
}
