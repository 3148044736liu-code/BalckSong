import { postlive } from "./postlive/http.ts";
import { bindings } from "./bindings.ts";
import { startHub } from "./hub.ts";
import { workspace, databaseReady, startAuthorized } from "./workspace.ts";
import { createServer } from "node:http";
import { pipeline, type TideEvent } from "./pipeline.ts";
import { trend } from "../web/lib/demo.ts";

const samples = [
  ["岛上小熊", "双人套餐多少钱呀？"],
  ["木棉", "周六晚上还有空位吗？"],
  ["阿珂", "开车过来怎么停车？"],
  ["阿文", "套餐包含几人份的餐食？"],
  ["海风", "周末有优惠吗？"],
  ["小晴", "想看海边的营位！"],
];
export function replay() {
  const events: TideEvent[] = [];
  const publish = pipeline(
    {
      merchant_id: "sample",
      session_id: "sunset-v1",
      roomId: "demo",
      simulated: true,
    },
    (e) => events.push(e),
  );
  samples.forEach(([nickname, content], i) => {
    const point = trend[25 + i];
    const ts = Date.parse("2026-12-04T" + point.time + ":00+08:00");
    const base = { ts, receivedAt: ts, roomId: "demo", platform: "douyin" };
    publish({
      ...base,
      id: "metric-" + i,
      type: "room",
      data: { total: point.online },
    });
    publish({
      ...base,
      id: "chat-" + i,
      type: "chat",
      user: { nickname },
      data: { content },
    });
  });
  return events;
}
export function createApp(interval = 4000) {
  return createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url?.startsWith("/postlive/")) {
      void postlive(req, res);
      return;
    }
    if (req.url === "/workspace") {
      void workspace(req, res, replay);
      return;
    }
    if (req.url === "/dbready") {
      void databaseReady().then((ok) => res.writeHead(ok ? 204 : 503).end());
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    if (req.url === "/livez") {
      res.writeHead(204).end();
      return;
    }
    if (req.url === "/readyz") {
      res.writeHead(replay().length === samples.length * 2 ? 204 : 503).end();
      return;
    }
    if (req.url !== "/demo/events") {
      res.writeHead(404).end();
      return;
    }
    const events = replay();
    let cursor = Number(req.headers["last-event-id"] ?? 0);
    if (!Number.isInteger(cursor) || cursor < 0 || cursor > events.length) {
      res.writeHead(400).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 2000\n\n");
    function next() {
      const end = Math.min(events.length, cursor + 2 - (cursor % 2));
      while (cursor < end) {
        const event = events[cursor++];
        res.write(
          "id: " + cursor + "\ndata: " + JSON.stringify(event) + "\n\n",
        );
      }
      if (cursor === events.length) {
        clearInterval(timer);
        res.end("event: complete\ndata: {}\n\n");
      }
    }
    const timer = setInterval(next, interval);
    res.on("close", () => clearInterval(timer));
    next();
  });
}
if (import.meta.main) {
  const server = createApp();
  if (
    process.env.TIDE_HUB_SOCKET &&
    !process.env.TIDE_DYHUB_PORT &&
    !process.env.TIDE_COLLECTOR_SOCKET
  ) {
    const rooms = Array.from(bindings().values(), (entry) => entry.roomId);
    await startHub(process.env.TIDE_HUB_SOCKET, new Set(rooms));
  }
  void startAuthorized();
  if (
    process.env.LISTEN_PID === String(process.pid) &&
    process.env.LISTEN_FDS === "1"
  )
    server.listen({ fd: 3 });
  else server.listen(0, "127.0.0.1", () => console.log(server.address()));
}
