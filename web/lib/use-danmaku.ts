import { appPath } from "@/lib/app-path";
import { useEffect, useRef, useState } from "react";
import { questions as sample, trend } from "@/lib/demo";

type Entry = {
  event_id: string;
  timestamp: string;
  session_id: string;
  source: string;
  simulated: boolean;
};
type Message = Entry &
  (
    | {
        type: "chat";
        nickname: string;
        content: string;
        reply: string;
        intent: string;
      }
    | { type: "room"; online: number }
  );
const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Shanghai",
});
const base = trend.slice(0, 25);

export function useDanmaku() {
  const channel = useRef<EventSource | null>(null);
  const [state, setState] = useState("未开始");
  const [questions, setQuestions] = useState(sample);
  const [points, setPoints] = useState(base);
  useEffect(() => () => channel.current?.close(), []);
  function close(status: string) {
    channel.current?.close();
    channel.current = null;
    setState(status);
  }
  function start() {
    channel.current?.close();
    setQuestions(sample);
    setPoints(base);
    setState("连接中");
    const source = new EventSource(appPath("/api/demo/events"));
    channel.current = source;
    const seen = new Set<string>();
    let retries = 0;
    source.onopen = () => setState("模拟推送中");
    source.onerror = () => {
      if (channel.current !== source) return;
      if (source.readyState === EventSource.CLOSED || ++retries > 4)
        close("连接中断");
      else setState("断线重连中");
    };
    source.onmessage = ({ data }) => {
      if (channel.current !== source) return;
      try {
        const event: Message = JSON.parse(data);
        if (
          event.simulated !== true ||
          event.session_id !== "sunset-v1" ||
          event.source !== "dyhub-replay" ||
          !event.event_id
        )
          throw Error();
        if (seen.has(event.event_id)) return;
        const time = clock.format(new Date(event.timestamp));
        if (
          event.type === "chat" &&
          [event.nickname, event.content, event.intent, event.reply].every(
            (x) => typeof x === "string" && x,
          )
        ) {
          setQuestions((items) => [
            ...items,
            [event.nickname, event.content, event.intent, time, event.reply],
          ]);
        } else if (
          event.type === "room" &&
          Number.isSafeInteger(event.online) &&
          event.online >= 0
        ) {
          setPoints((items) => [
            ...items,
            {
              minute: items.length,
              stage: Math.floor(items.length / 10),
              time: time.slice(0, 5),
              online: event.online,
            },
          ]);
        } else throw Error();
        seen.add(event.event_id);
      } catch {
        close("数据异常");
      }
    };
    source.addEventListener("complete", () => {
      if (channel.current === source) close("回放完成");
    });
  }
  const last = points.at(-1)!;
  const before = points.at(-6)!;
  const change = last.online - before.online;
  const diagnosis =
    "近 5 分钟在线" +
    (change === 0
      ? "持平"
      : (change > 0 ? "增加 " : "减少 ") + Math.abs(change) + " 人");
  return {
    state,
    questions,
    points,
    diagnosis,
    change,
    last,
    before,
    start,
    stop: () => close("已停止"),
    running: ["连接中", "模拟推送中", "断线重连中"].includes(state),
  };
}
export type Feed = ReturnType<typeof useDanmaku>;
