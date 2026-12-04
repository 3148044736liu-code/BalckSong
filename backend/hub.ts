import { createServer } from "node:http";
import { chmod, lstat, unlink } from "node:fs/promises";
import { once } from "node:events";
import { EventBus } from "./vendor/dyhub/pipeline/eventBus.ts";
import { WsDispatcher } from "./vendor/dyhub/dispatch/wsServer.ts";
import { parse } from "./pipeline.ts";
import type { DanmakuEvent } from "./vendor/dyhub/types/events.ts";

// Only the service account can publish. No HTTP route from the public server.
export async function startHub(path: string, allowed: ReadonlySet<string>) {
  const existing = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) {
    if (!existing.isSocket() || existing.uid !== process.getuid?.())
      throw Error("Invalid DyHub socket");
    await unlink(path);
  }
  const bus = new EventBus();
  const subscribers = new Map<string, number>();
  const server = createServer({ requestTimeout: 5000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && req.url === "/readyz") {
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          configured: allowed.size > 0,
          subscribed: subscribers.size > 0,
        }),
      );
      return;
    }
    if (req.method !== "POST" || req.url !== "/events") {
      res.writeHead(404).end();
      return;
    }
    if (!allowed.size) {
      res.writeHead(503).end();
      return;
    }
    if (req.headers["content-type"] !== "application/json") {
      res.writeHead(415).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const raw = JSON.parse(Buffer.concat(chunks).toString()) as DanmakuEvent;
      if (
        !allowed.has(raw?.roomId) ||
        !parse(raw, {
          roomId: raw.roomId,
          merchant_id: "local",
          session_id: "ingress",
          simulated: false,
        })
      ) {
        res.writeHead(400).end();
        return;
      }
      if (!subscribers.has(raw.roomId)) {
        res.writeHead(409).end();
        return;
      }
      bus.publish(raw);
      res.writeHead(202).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  const dispatcher = new WsDispatcher(server, bus, {
    subscribe(room) {
      if (!allowed.has(room)) return;
      subscribers.set(room, (subscribers.get(room) ?? 0) + 1);
      return () => {
        const left = (subscribers.get(room) ?? 1) - 1;
        if (left) subscribers.set(room, left);
        else subscribers.delete(room);
      };
    },
  });
  server.listen(path);
  await once(server, "listening");
  await chmod(path, 0o600);
  return () => {
    dispatcher.close();
    server.close();
  };
}
