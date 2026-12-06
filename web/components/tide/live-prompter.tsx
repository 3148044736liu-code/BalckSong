import { useEffect, useRef, useState } from "react";
import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiChatVoiceLine,
} from "@remixicon/react";
import { ReplyReader } from "./reply-reader";
import { appPath } from "@/lib/app-path";
import type { Workspace } from "@/lib/workspace";
import styles from "./live-prompter.module.css";

type Topic = { id: string; label: string; line: string; next: string[] };
type Signal = { at: number; topic?: string; next?: string[]; reply?: string };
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
export function LiveTopics({ w, active, topic }: { w?: Workspace; active: boolean; topic: string }) {
  if (!w?.session) return <div className="assist-answer"><h3><RiChatVoiceLine />本环节开场提问</h3>
    <ReplyReader text={topic} /></div>;
  return <SessionTopics key={w.session.id} w={w} active={active} />;
}

function SessionTopics({ w, active }: { w: Workspace; active: boolean }) {
  const session = w.session!;
  const started = Date.parse(session.started);
  const [deck, setDeck] = useState<Topic[]>([]);
  const [deckState, setDeckState] = useState("正在读取本场话题…");
  const [index, setIndex] = useState(0),
    [next, setNext] = useState<string[]>([]);
  const [paused, setPaused] = useState(true);
  const clock = useRef(0);
  const cursor = useRef(Math.max(0, Date.now() - started - 1200));
  const shown = useRef<{ id: string; at: number }[]>([]);
  const live = useRef({ w, deck });
  live.current = { w, deck };
  const current = deck[index % Math.max(1, deck.length)];
  const validNext =
    next.length === 2 && next.every((s) => current?.next.includes(s));
  const now = () => Date.now() + clock.current;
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
        setDeckState("本场暂无可用话题");
        setDeck((prev) =>
          JSON.stringify(prev) === JSON.stringify(data.deck) ? prev : data.deck,
        );
      } catch {
        /* Keep the reply available while the deck is unavailable. */
        if (!ctrl.signal.aborted) {
          setDeck([]);
          setDeckState("话题暂时无法读取");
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
    if (!active || !current) return;
    const history = shown.current;
    if (history.at(-1)?.id !== current.id)
      history.push({ id: current.id, at: now() - started });
    if (history.length > 20) history.shift();
  }, [active, current?.id, started]);
  useEffect(() => {
    if (!active || validNext || paused || deck.length < 2)
      return;
    const id = setTimeout(
      () => setIndex((i) => (i + 1) % deck.length),
      rotateMs,
    );
    return () => clearTimeout(id);
  }, [active, validNext, paused, index, deck.length]);
  const listening = active && !session.ended && !!current && !!w.data.liveASR;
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
          const { deck } = live.current;
          if (!s.topic || !s.next?.length) continue;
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
  if (!current) return <p className="topic-empty">{session.ended ? "本场直播已结束" : deckState}</p>;
  function move(d: number) {
    setIndex((i) => (i + d + deck.length) % deck.length);
    setNext([]);
    setPaused(true);
  }
  return (
    <section className={styles.board + " assist-topics"} aria-label="主播话题提词板">
          <div className={styles.top}>
            <strong>
              <RiChatVoiceLine size={18} />{" "}
              本场冷场话题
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

            </div>
          </div>
          <div className={styles.line} key={current.id}>
            <small>{current.label}</small>
            <ReplyReader text={current.line} />
          </div>
          {validNext && (
            <div className={styles.choices} aria-live="polite">
              <strong>下一句可以说</strong>
              {next.map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>
          )}
          {!validNext && deck.length > 1 && (
            <button
              type="button"
              className={styles.pause}
              onClick={() => setPaused((v) => !v)}
            >
              {paused ? "继续轮播" : "暂停轮播"}
            </button>
          )}
    </section>
  );
}
