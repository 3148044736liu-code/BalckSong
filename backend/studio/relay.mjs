import { receiver } from "./receiver.mjs";
import { serve } from "./gateway.mjs";
import { EventBus } from "../vendor/dyhub/pipeline/eventBus.ts";
import { access, chmod } from "node:fs/promises";
const room = process.env.TIDE_STUDIO_ROOM;
if (
  process.env.LISTEN_PID !== String(process.pid) ||
  process.env.LISTEN_FDS !== "1"
)
  throw Error("Studio socket required");
const bus = new EventBus();
const stateDirectory =
  process.env.TIDE_DEVICE_STATE ?? process.env.STATE_DIRECTORY;
if (stateDirectory) await access(stateDirectory, 2);
const studio = await receiver(
  { fd: 3 },
  room,
  process.env.TIDE_STUDIO_DIGEST,
  bus,
  stateDirectory && stateDirectory + "/device.json",
);
const path = process.env.RUNTIME_DIRECTORY + "/collector.sock";
const stop = await serve(path, new Set([room]), studio, bus);
await chmod(path, 0o660);
process.once("SIGTERM", async () => {
  await stop();
  studio.close();
  process.exit(0);
});
