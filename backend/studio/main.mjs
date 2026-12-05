import { displayUser, publicChatText, userAvatar } from "./display-user.mjs";
import { randomUUID } from "node:crypto";
import { EventBus } from "./dist/pipeline/eventBus.js";
import { EventDeduplicator } from "./dist/pipeline/dedupe.js";
import { normalize } from "./dist/pipeline/normalizer.js";
import { BrowserManager } from "./dist/collector/browser.js";
import { Collector } from "./dist/collector/collector.js";
import { serve } from "./gateway.mjs";

if (
  process.env.LISTEN_PID !== String(process.pid) ||
  process.env.LISTEN_FDS !== "1"
)
  throw Error("Private socket required");
const bindings = new Map(JSON.parse(process.env.TIDE_HUB_BINDINGS).map(row => [row.roomId, row]));
const rooms = new Set(bindings.keys());
if (
  !rooms.size ||
  [...rooms].some((id) => typeof id !== "string" || !/^\d{1,24}$/.test(id))
)
  throw Error("Invalid room configuration");
const bus = new EventBus();
const seen = new EventDeduplicator(10000);
const browser = new BrowserManager({
  executablePath: process.env.DYHUB_CHROME,
  headless: true,
});
await browser.init();
const collector = new Collector({
  browser,
  onMessage(msg, meta) {
    if (!rooms.has(meta.roomId)) return;
    const event = normalize(msg, meta, userAvatar);
    if (!event || !["room", "chat"].includes(event.type)) return;
    if (seen.isDuplicate(meta.roomId + ":" + event.id)) return;
    // Forward the approved display fields from this event only.
    const { id, type, roomId, ts, platform } = event;
    const data =
      type === "chat"
        ? { content: publicChatText(event) }
        : { total: event.data.total };
    bus.publish({
      id,
      type,
      roomId,
      ts,
      platform,
      user: displayUser(event, undefined, bindings.get(roomId)),
      data,
    });
  },
  onStatusChange(roomId, status) {
    if (!rooms.has(roomId)) return;
    bus.publish({
      id: randomUUID(),
      type: "roomStatus",
      roomId,
      platform: "douyin",
      ts: Date.now(),
      data: { status },
    });
  },
});
const close = await serve({ fd: 3 }, rooms, collector, bus);
process.once("SIGTERM", async () => {
  await close();
  await browser.close();
  process.exit(0);
});
