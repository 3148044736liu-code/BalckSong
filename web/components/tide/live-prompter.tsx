import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiCloseLine,
  RiChatVoiceLine,
} from "@remixicon/react";
import { appPath } from "@/lib/app-path";
import type { Workspace } from "@/lib/workspace";
import styles from "./live-prompter.module.css";

type Topic = { id: string; label: string; line: string; next: string[] };
type Signal = { at: number; topic?: string; next?: string[]; reply?: string };
type Mode = "reply" | "full" | "docked" | "closing";
const quietMs = 30000;
const rotateMs = 9000;
async function request(
  session: string,
  action: string,
  params: Record<string, number>,
  signal: AbortSignal,
) {
  const response = await fetch(appPath("/api/live-cues"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Tide": "1" },
    cache: "no-store",
    body: JSON.stringify({ session, action, ...params }),
    signal,
  });
  if (!response.ok) throw Error("提词暂不可用");
  return response.json();
}
type Props = {
  active: boolean;
  select: (index: number) => void;
  manualPick: number;
  hasCurrentReply: boolean;
  children: ReactNode;
};
export function LivePrompter({ w, ...props }: Props & { w?: Workspace }) {
  return w?.session ? (
    <SessionPrompter key={w.session.id} w={w} {...props} />
  ) : (
    props.children
  );
}
function SessionPrompter({
  w,
  active,
  select,
  manualPick,
  hasCurrentReply,
  children,
}: Props & { w: Workspace }) {
  const session = w.session!;
  const started = Date.parse(session.started);
  const latest = w.messages.at(-1);
  const arrival = latest
    ? Date.parse(latest.received ?? latest.occurred)
    : started;
  const [mode, setMode] = useState<Mode>("reply"),
    [deck, setDeck] = useState<Topic[]>([]);
  const [index, setIndex] = useState(0),
    [next, setNext] = useState<string[]>([]);
  const [baseline, setBaseline] = useState(arrival);
  const [paused, setPaused] = useState(false);
  const lastSeen = useRef(latest?.event_id);
  const clock = useRef(0),
    cursor = useRef(0),
    docking = useRef(Infinity);
  const shown = useRef<{ id: string; at: number }[]>([]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const live = useRef({ w, select, deck, hasCurrentReply });
  live.current = { w, select, deck, hasCurrentReply };
  const current = deck[index % Math.max(1, deck.length)];
  const validNext =
    next.length === 2 && next.every((s) => current?.next.includes(s));
  const now = () => Date.now() + clock.current;
  function close() {
    modeRef.current = "closing";
    setMode("closing");
    setBaseline(now());
    setNext([]);
    setPaused(false);
  }
  function dock(at: number) {
    if (modeRef.current === "full") {
      docking.current = at;
      modeRef.current = "docked";
      setMode("docked");
    }
  }
  useEffect(() => {
    if (!active || session.ended) return;
    const ctrl = new AbortController();
    async function refresh() {
      try {
        const data = await request(
          session.id,
          "deck",
          {},
          AbortSignal.any([ctrl.signal, AbortSignal.timeout(7000)]),
        );
        if (ctrl.signal.aborted) return;
        clock.current = data.now - Date.now();
        setBaseline((b) => Math.max(b, data.lastChat));
        setDeck((prev) =>
          JSON.stringify(prev) === JSON.stringify(data.deck) ? prev : data.deck,
        );
      } catch {
        /* Keep the reply available while the deck is unavailable. */
        if (!ctrl.signal.aborted) {
          setDeck([]);
          setMode("reply");
          setNext([]);
        }
      }
    }
    void refresh();
    const id = setInterval(refresh, 30000);
    return () => {
      ctrl.abort();
      clearInterval(id);
    };
  }, [session.id, session.ended, active]);
  useEffect(() => {
    if (!latest || lastSeen.current === latest.event_id) return;
    const previous = live.current.w.messages.findIndex(
      (m) => m.event_id === lastSeen.current,
    );
    const firstIncoming = live.current.w.messages[previous + 1] ?? latest;
    lastSeen.current = latest.event_id;
    setBaseline((b) => Math.max(b, arrival));
    if (modeRef.current === "full" || modeRef.current === "docked") {
      dock(Date.parse(firstIncoming.received ?? firstIncoming.occurred));
      if (!live.current.hasCurrentReply) live.current.select(live.current.w.messages.length - 1);
    }
  }, [latest?.event_id, arrival]);
  const lastPick = useRef(manualPick);
  useEffect(() => {
    if (lastPick.current !== manualPick) {
      lastPick.current = manualPick;
      if (modeRef.current === "full") dock(now());
    }
  }, [manualPick]);
  useEffect(() => {
    if (!active || session.ended || mode !== "reply" || !deck.length || w.error)
      return;
    const timeout = setTimeout(
      () => {
        cursor.current = Math.max(0, now() - started - 1200);
        shown.current = [];
        setNext([]);
        setPaused(false);
        setMode("full");
      },
      Math.max(0, baseline + quietMs - now()),
    );
    return () => clearTimeout(timeout);
  }, [mode, active, session.ended, baseline, deck.length, started, w.error]);
  useEffect(() => {
    if (mode !== "closing") return;
    const id = setTimeout(() => setMode("reply"), 230);
    return () => clearTimeout(id);
  }, [mode]);
  useEffect(() => {
    if (!active || mode === "reply" || mode === "closing" || !current) return;
    const history = shown.current;
    if (history.at(-1)?.id !== current.id)
      history.push({ id: current.id, at: now() - started });
    if (history.length > 20) history.shift();
  }, [mode, active, current?.id, started]);
  useEffect(() => {
    if (!active || mode !== "full" || validNext || paused || deck.length < 2)
      return;
    const id = setTimeout(
      () => setIndex((i) => (i + 1) % deck.length),
      rotateMs,
    );
    return () => clearTimeout(id);
  }, [active, mode, validNext, paused, index, deck.length]);
  const waitingQuestion =
    mode === "docked" &&
    w.messages.some(
      (m) =>
        Date.parse(m.received ?? m.occurred) >= docking.current &&
        !m.answered &&
        !m.payload.ignored &&
        !["互动", "问候"].includes(m.payload.intent) &&
        m.payload.scene !== "问候",
    );
  useEffect(() => {
    if (mode !== "docked" || !active || waitingQuestion) return;
    const id = setTimeout(
      () => {
        setNext([]);
        setMode("full");
      },
      Math.max(0, baseline + quietMs - now()),
    );
    return () => clearTimeout(id);
  }, [mode, active, waitingQuestion, baseline]);
  const listening =
    active && (mode === "full" || mode === "docked") && !!w.data.liveASR;
  useEffect(() => {
    if (!listening) return;
    const ctrl = new AbortController();
    let busy = false;
    async function poll() {
      const end = Number(live.current.w.data.liveSpeech?.end_ms);
      if (busy || !end || end <= cursor.current) return;
      busy = true;
      try {
        const result = await request(
          session.id,
          "speech",
          { after: Math.floor(cursor.current), end },
          AbortSignal.any([ctrl.signal, AbortSignal.timeout(13500)]),
        );
        if (ctrl.signal.aborted) return;
        cursor.current = Math.max(cursor.current, result.cursor ?? end);
        for (const s of result.signals as Signal[]) {
          const { w, deck } = live.current;
          if (s.reply && modeRef.current === "docked") {
            const q = w.messages.find((m) => m.event_id === s.reply);
            if (
              q &&
              Date.parse(q.received ?? q.occurred) >= docking.current &&
              started + s.at >= docking.current
            ) {
              close();
              break;
            }
          }
          if (modeRef.current !== "full" || !s.topic || !s.next?.length)
            continue;
          const h = shown.current;
          const shownAtSpeech = h.some(
            (item, i) =>
              item.id === s.topic &&
              s.at >= item.at - 1200 &&
              s.at <= (h[i + 1]?.at ?? Infinity) + 1200,
          );
          const i = deck.findIndex((t) => t.id === s.topic);
          if (
            i >= 0 &&
            shownAtSpeech &&
            s.next.every((line) => deck[i].next.includes(line))
          ) {
            setIndex(i);
            setNext(s.next);
          }
        }
      } catch {
        /* The next tick can retry. Server caches completed model decisions. */
      } finally {
        busy = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 950);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [listening, session.id, started]);
  useEffect(() => {
    if (mode !== "docked") return;
    const answered = w.messages.some(
      (m) =>
        m.answered &&
        m.payload.hostAnswer &&
        Date.parse(m.received ?? m.occurred) >= docking.current &&
        started + m.payload.hostAnswer.startMs >= docking.current,
    );
    if (answered) close();
  }, [mode, w.messages, started]);
  const visible = mode !== "reply" && !!current && !!deck.length;
  function move(d: number) {
    setIndex((i) => (i + d + deck.length) % deck.length);
    setNext([]);
    setPaused(false);
  }
  return (
    <div className={styles.area} data-mode={visible ? mode : "reply"}>
      <div className={styles.reply}>{children}</div>
      {visible && (
        <section className={styles.board} aria-label="主播话题提词板">
          <div className={styles.top}>
            <strong>
              <RiChatVoiceLine size={18} />{" "}
              {mode === "full" ? "主播话题" : "正在聊的话题"}
            </strong>
            <div className={styles.controls}>
              <button
                type="button"
                aria-label="上一条话题"
                onClick={() => move(-1)}
              >
                <RiArrowLeftSLine />
              </button>
              <span>
                {(index % deck.length) + 1} / {deck.length}
              </span>
              <button
                type="button"
                aria-label="下一条话题"
                onClick={() => move(1)}
              >
                <RiArrowRightSLine />
              </button>
              <button type="button" aria-label="收起提词板" onClick={close}>
                <RiCloseLine />
              </button>
            </div>
          </div>
          <div className={styles.line} key={current.id}>
            <small>{current.label}</small>
            <p>{current.line}</p>
          </div>
          {mode === "full" && validNext && (
            <div className={styles.choices} aria-live="polite">
              <strong>下一句可以说</strong>
              {next.map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>
          )}
          {mode === "full" && !validNext && (
            <button
              type="button"
              className={styles.pause}
              onClick={() => setPaused((v) => !v)}
            >
              {paused ? "继续轮播" : "暂停轮播"}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
