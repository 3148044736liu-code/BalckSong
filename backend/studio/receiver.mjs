import {
  remembered,
  remember,
  safeReason,
  uuid,
  validText,
} from "./device.mjs";
import { displayUser } from "./display-user.mjs";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer, WebSocket } from "ws";

function supportsRoomSync(version) {
  return version === "1.4.0" || version === "1.4.1" || version === "1.4.2" || version === "1.4.3";
}

export async function receiver(listener, roomId, digest, bus, deviceFile) {
  const expected = Buffer.from(digest, "hex");
  if (expected.length !== 32 || !/^\d{1,24}$/.test(roomId))
    throw Error("Invalid source configuration");
  const server = createServer((req, res) => res.writeHead(404).end());
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 8192,
    perMessageDeflate: false,
  });
  let source;
  let ticket;
  let login;
  // Credentials stay tied to the original merchant binding; the live room can move.
  const anchor=roomId;
  let desktop = remembered(deviceFile, anchor);
  let sync = randomUUID();
  let pending;
  const hash = (value) => createHash("sha256").update(value).digest();
  function issue() {
    const code = randomBytes(12).toString("hex");
    const expires = Date.now() + 300000;
    ticket = { digest: hash(code), expires };
    return { code, expires };
  }
  let current;
  let alive = false;
  function setStatus(status) {
    if (!current || current.status === status) return;
    current.status = status;
    bus.publish({
      type: "roomStatus",
      id: randomUUID(),
      ts: Date.now(),
      platform: "douyin",
      roomId,
      data: { status },
    });
  }
  function notify() {
    if (source?.readyState !== WebSocket.OPEN) return;
    const canFollow = supportsRoomSync(source.version) || roomId === anchor;
    source.send(JSON.stringify({ roomId, sync, run: canFollow ? current?.id ?? null : null,
      ...(current && !canFollow ? { awaitingVersion: true } : {}) }));
  }
  server.on("upgrade", (req, socket, head) => {
    const auth = req.headers.authorization ?? "";
    const pairing =
      /^Pair [a-f0-9]{24}$/.test(auth) &&
      ticket &&
      ticket.expires > Date.now() &&
      timingSafeEqual(ticket.digest, hash(auth.slice(5)));
    const credential =
      /^Bearer [a-f0-9]{64}$/.test(auth) && hash(auth.slice(7));
    const resume =
      credential && desktop && timingSafeEqual(credential, desktop.digest);
    const legacy = credential && timingSafeEqual(expected, credential);
    if (
      req.url !== "/studio" ||
      req.headers.origin ||
      !(pairing || resume || (legacy && !source?.desktop))
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const previous = source;
      ws.desktop = Boolean(pairing || resume);
      if (pairing) {
        login = undefined;
        ticket = undefined;
        const token = randomBytes(32).toString("hex");
        const next = { digest: hash(token) };
        try {
          remember(deviceFile, anchor, next.digest);
        } catch {
          ws.close(1011);
          return;
        }
        desktop = next;
        ws.send(JSON.stringify({ token, roomId: anchor }));
      }
      pending?.finish("unknown");
      source = ws;
      if (previous) {
        previous.close(4001, "Replaced");
        setTimeout(() => previous.terminate(), 2000).unref();
      }
      alive = true;
      ws.on("error", () => ws.terminate());
      ws.on("pong", () => {
        if (source === ws) alive = true;
      });
      ws.once("close", () => {
        if (source !== ws) return;
        pending?.finish("unknown");
        source = undefined;
        setStatus("error");
      });
      ws.on("message", (body, binary) => {
        if (ws !== source || binary) return;
        const received = Date.now();
        let frame;
        try {
          frame = JSON.parse(body.toString());
        } catch {
          return;
        }
        if (frame?.clock === "ping" && Number.isFinite(frame.client)) {
          if (!ws.lastClock || received - ws.lastClock >= 100) {
            ws.lastClock = received;
            ws.send(
              JSON.stringify({
                clock: "pong",
                client: frame.client,
                received,
                sent: Date.now(),
              }),
            );
          }
          return;
        }
        if (ws.desktop && ["open", "copy"].includes(frame?.access)) {
          const ticket = randomBytes(24).toString("hex");
          login = { digest: hash(ticket), expires: Date.now() + 300000 };
          ws.send(JSON.stringify({ access: frame.access, ticket }));
          return;
        }
        if (ws.desktop && uuid.test(frame?.boot)) {
          const followsRooms = supportsRoomSync(frame.clientVersion);
          const previouslySyncedClient = supportsRoomSync(ws.version);
          if (previouslySyncedClient && !followsRooms) return;
          ws.lastCapability = received;
          ws.version = followsRooms || frame.clientVersion === "1.3.0" ? frame.clientVersion : null;
          ws.confirmed = followsRooms && frame.sync === sync && frame.roomId === roomId &&
            frame.run === (current?.id ?? null) ? sync : null;
          if (followsRooms && !previouslySyncedClient && roomId !== anchor && current) notify();
          ws.reason = safeReason(frame.senderReason);
          ws.boot = frame.boot;
          ws.sender =
            frame.sender === true && current && frame.run === current.id && (followsRooms ? ws.confirmed === sync : roomId === anchor)
              ? current.id
              : null;
          return;
        }
        if (!current || frame?.run !== current.id) return;
        if (supportsRoomSync(ws.version)) {
          if (frame.sync !== sync || frame.roomId !== roomId) return;
        } else if (roomId !== anchor) return;
        if (
          frame.ack &&
          pending &&
          pending.id === frame.ack.id &&
          ["submitted", "failed", "unknown"].includes(frame.ack.state)
        ) {
          pending.finish(frame.ack.state, safeReason(frame.ack.reason));
          return;
        }
        if (
          ["connecting", "live", "closed", "stopped", "error"].includes(
            frame.status,
          )
        ) {
          setStatus(frame.status);
          return;
        }
        const e = frame.event;
        if (
          e?.roomId !== roomId ||
          typeof e.id !== "string" ||
          !e.id ||
          e.id.length > 160 ||
          !Number.isSafeInteger(e.ts) ||
          e.ts < current.since - 1000 ||
          e.ts > Date.now() + 60000
        )
          return;
        let data;
        if (
          e.type === "chat" &&
          typeof e.data?.content === "string" &&
          e.data.content.length <= 500
        )
          data = { content: e.data.content };
        else if (
          e.type === "room" &&
          Number.isSafeInteger(e.data?.total) &&
          e.data.total >= 0
        )
          data = { total: e.data.total };
        else return;
        setStatus("live");
        bus.publish({
          platform: "douyin",
          roomId,
          id: e.id,
          type: e.type,
          ts: e.ts,
          timing:
            e.timing && typeof e.timing === "object"
              ? {
                  source: e.timing.source,
                  precision_ms: e.timing.precision_ms,
                  captured_at: e.timing.captured_at,
                  uncertainty_ms: e.timing.uncertainty_ms,
                  calibrated: e.timing.calibrated === true,
                }
              : undefined,
          user: displayUser(e),
          data,
        });
      });
      setStatus("connecting");
      notify();
    });
  });
  const heart = setInterval(() => {
    if (!source) return;
    if (!alive) return source.terminate();
    alive = false;
    source.ping();
  }, 15000);
  server.listen(listener);
  await once(server, "listening");
  return {
    issue,
    redeem(code) {
      if (
        !/^[a-f0-9]{48}$/.test(code) ||
        !login ||
        login.expires <= Date.now() ||
        !timingSafeEqual(login.digest, hash(code))
      )
        return false;
      login = undefined;
      return true;
    },
    selectTarget(next) {
      if (current || !/^[0-9]{1,24}$/.test(next) || !/[1-9]/.test(next)) return false;
      if (next!==roomId) {
        roomId=next;
        sync=randomUUID();
        if(source) source.sender=null;
        notify();
      }
      return true;
    },
    device() {
      const connected = Boolean(
        source?.desktop && source.readyState === WebSocket.OPEN,
      );
      const seenAt = source?.lastCapability || null;
      const fresh = connected && seenAt && Date.now() - seenAt < 8500;
      return {
        roomId, anchor,
        synced: Boolean(fresh && source.confirmed===sync),
        boot: source?.boot ?? null,
        run: current?.id ?? null,
        connected,
        seenAt,
        roomStatus: current?.status ?? "idle",
        version: source?.version ?? null,
        reason: !connected
          ? "device_offline"
          : !fresh
            ? "device_stale"
            : (source.reason ?? (source.sender ? "ready" : "legacy")),
        sender: Boolean(
          fresh &&
          current?.status === "live" &&
          current &&
          source.sender === current.id,
        ),
      };
    },
    reply(id, run, text) {
      if (!uuid.test(id) || !validText(text))
        return { state: "failed", reason: "invalid_text" };
      if (!current || run !== current.id)
        return { state: "failed", reason: "room_changed" };
      if (pending) return { state: "failed", reason: "sender_busy" };
      const state = this.device();
      if (!state.sender)
        return {
          state: "failed",
          reason: state.reason === "ready" ? "sender_unready" : state.reason,
        };
      return new Promise((resolve) => {
        const finish = (
          state,
          reason = state === "unknown" ? "receipt_missing" : null,
        ) => {
          clearTimeout(timer);
          pending = undefined;
          resolve({ state, reason });
        };
        const timer = setTimeout(() => finish("unknown"), 8000);
        pending = { id, finish };
        try {
          source.send(JSON.stringify({ run, roomId, sync, command: { id, text } }));
        } catch {
          finish("unknown");
        }
      });
    },
    online: () => source?.readyState === WebSocket.OPEN,
    connect(id) {
      if (id !== roomId) throw Error("Unknown room");
      sync=randomUUID();
      current = {
        id: randomUUID(),
        since: Date.now(),
        status: source ? "connecting" : "error",
      };
      notify();
      return this.getRoomInfo(id);
    },
    getRoomInfo(id) {
      return id === roomId && current
        ? { roomId, status: current.status }
        : null;
    },
    removeRoom(id) {
      if (id !== roomId) return;
      pending?.finish("unknown");
      current = undefined;
      sync=randomUUID();
      notify();
    },
    close() {
      clearInterval(heart);
      source?.terminate();
      sockets.close();
      server.close();
    },
  };
}
