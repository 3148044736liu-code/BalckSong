import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";

// This gateway is local to systemd. The web application owns session authorization.
export async function serve(listener, rooms, collector, bus) {
  // Only the authenticated workspace service can reach this private Unix socket.
  // Keep the pairing and desktop-login authority stable across target changes.
  let selected;
  const accepts=(room)=>selected ? room===selected : rooms.has(room);
  const clients = new Map();
  const active = new Map();
  const jobs = new Map();

  function serialize(room, work) {
    const result = (jobs.get(room) ?? Promise.resolve()).then(work);
    const settled = result.catch(() => {});
    jobs.set(room, settled);
    settled.then(() => {
      if (jobs.get(room) === settled) jobs.delete(room);
    });
    return result;
  }
  function release(room) {
    const entry = active.get(room);
    if (!entry) return;
    clearTimeout(entry.timer);
    active.delete(room);
    for (const ws of entry.peers) ws.close(1000);
    return serialize(room, () => collector.removeRoom(room));
  }
  const http = createServer({ requestTimeout: 5000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      req.method === "GET" &&
      (req.url === "/readyz" || req.url === "/livez")
    ) {
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          device: collector.device?.(),
          configured: rooms.size > 0,
          subscribed: clients.size > 0,
          active: active.size,
          sourceOnline: collector.online?.(),
        }),
      );
      return;
    }
    const move=req.url?.match(/^\/sync-room\/(\d{1,24})\/(\d{1,24})$/);
    if(req.method==="POST" && move && rooms.size===1 && rooms.has(move[1]) &&
       collector.selectTarget && !req.headers.origin && /[1-9]/.test(move[2])){
      if([...active.keys()].some(id=>id!==move[2]) || !collector.selectTarget(move[2]))
        return res.writeHead(409).end();
      selected=move[2];
      return res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({ok:true}));
    }
    const loginRoom = req.url?.match(/^\/desktop-login\/(\d{1,24})$/)?.[1];
    if (req.method === "POST" && rooms.has(loginRoom) && collector.redeem) {
      try {
        let body = "";
        for await (const chunk of req) {
          if (body.length + chunk.length > 128) return res.writeHead(413).end();
          body += chunk;
        }
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ ok: collector.redeem(JSON.parse(body).code) }));
      } catch {
        return res.writeHead(400).end();
      }
    }
    const dest = req.url?.match(/^\/reply\/(\d{1,24})$/)?.[1];
    if (req.method === "POST" && accepts(dest) && collector.reply) {
      try {
        let body = "";
        for await (const chunk of req) {
          if (body.length + chunk.length > 2048)
            return res.writeHead(413).end();
          body += chunk;
        }
        const { id, run, text } = JSON.parse(body);
        const receipt = await collector.reply(id, run, text);
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(receipt));
      } catch {
        return res.writeHead(400).end();
      }
    }
    const pair = req.url?.match(/^\/pair\/(\d{1,24})$/)?.[1];
    if (req.method === "POST" && rooms.has(pair) && collector.issue) {
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(collector.issue()));
    }
    const room = req.url?.match(/^\/api\/rooms\/(\d{1,24})\/disconnect$/)?.[1];
    if (req.method !== "POST" || !accepts(room))
      return res.writeHead(404).end();
    try {
      await release(room);
      await jobs.get(room);
      res.writeHead(200).end();
    } catch {
      res.writeHead(503).end();
    }
  });
  const wss = new WebSocketServer({
    server: http,
    path: "/ws",
    maxPayload: 4096,
    perMessageDeflate: false,
  });
  function send(ws, frame) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 1048576) return ws.terminate();
    ws.send(JSON.stringify(frame));
  }
  wss.on("connection", (ws, req) => {
    const roomId = new URL(req.url, "http://localhost").searchParams.get(
      "roomId",
    );
    ws.on("error", () => ws.terminate());
    if (!accepts(roomId) || req.headers.origin) return ws.close(1008);
    const control = (type, room) =>
      send(ws, { type, roomId, room, ts: Date.now() });
    let entry = active.get(roomId);
    if (!entry) {
      entry = { peers: new Set(), timer: null };
      active.set(roomId, entry);
      entry.start = serialize(roomId, async () => {
        if (active.get(roomId) !== entry) return;
        return collector.connect(roomId);
      });
    }
    clearTimeout(entry.timer);
    clients.set(ws, roomId);
    entry.peers.add(ws);
    ws.once("close", () => {
      clients.delete(ws);
      entry.peers.delete(ws);
      if (!entry.peers.size && active.get(roomId) === entry) {
        entry.timer = setTimeout(() => {
          void release(roomId)?.catch(() =>
            console.error("room release failed"),
          );
        }, 15000);
      }
    });
    control("__hello");
    control("__connecting");
    entry.start
      .then((info) => {
        if (active.get(roomId) !== entry) return;
        const current = collector.getRoomInfo(roomId) ?? info;
        control("__connected", { roomId, status: current.status });
      })
      .catch(() => control("__error"));
  });
  const sub = bus.subscribe(undefined, (event) => {
    if (!["chat", "room", "roomStatus"].includes(event.type)) return;
    const peers = active.get(event.roomId)?.peers;
    if (!peers) return;
    for (const ws of peers) send(ws, event);
  });
  http.listen(listener);
  await once(http, "listening");
  return async () => {
    bus.unsubscribe(sub);
    for (const ws of clients.keys()) ws.terminate();
    wss.close();
    http.close();
    await Promise.allSettled([...active.keys()].map(release));
  };
}
