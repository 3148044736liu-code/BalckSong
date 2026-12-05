import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { receiver } from "./receiver.mjs";
import { acceptRoomSnapshot } from "./windows/room-snapshot.mjs";
import { roomChoices, parseLiveRoom } from "../room-sync.ts";

const home = "123456",
  next = "654321";
const approved = new Map([["a", { owner: "a", room: home, roomId: home }]]);
const env = {
  TIDE_SINGLE_STORE: "1",
  TIDE_SYNC_ROOMS: "0,654321,123456,x",
  TIDE_COLLECTOR_SOCKET: "/tmp/mock.sock",
};
assert.deepEqual(roomChoices("a", approved, env), [home, next]);
assert.deepEqual(roomChoices("b", approved, env), []);
assert.deepEqual(
  roomChoices("a", approved, { ...env, TIDE_SINGLE_STORE: "0" }),
  [home],
);
assert.equal(parseLiveRoom(" https://live.douyin.com/654321?from=room "), next);
for (const v of [
  "https://live.douyin.com.evil.org/123",
  "0",
  "xx42",
  "1".repeat(25),
  null,
])
  assert.equal(parseLiveRoom(v), "");
const dir = await mkdtemp(tmpdir() + "/tide-room-");
const r = await receiver(
  dir + "/studio",
  home,
  randomBytes(32).toString("hex"),
  { publish() {} },
);
const boot = randomUUID();
let token;
function connect(version) {
  const socket = new WebSocket("ws+unix://" + dir + "/studio:/studio", {
    headers: {
      authorization: token ? "Bearer " + token : "Pair " + r.issue().code,
    },
  });
  let last;
  socket.on("message", (raw) => {
    const f = JSON.parse(raw.toString());
    if (f.token) {
      token = f.token;
      return;
    }
    last = f;
    if (version === "1.4.0") assert.ok(acceptRoomSnapshot(f, home));
    socket.send(
      JSON.stringify({
        boot,
        clientVersion: version,
        run: f.run,
        roomId: f.roomId,
        sync: f.sync,
        sender: true,
      }),
    );
  });
  return { socket, last: () => last };
}
async function eventual(test) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await delay(10);
  }
  throw Error("Room state did not converge");
}
try {
  const first = connect("1.4.0");
  await eventual(() => r.device().synced);
  const before = first.last();
  assert.equal(before.roomId, home);
  assert(!acceptRoomSnapshot({ ...before, roomId: next }, home, before.sync));
  assert(!acceptRoomSnapshot({ run: randomUUID() }, home));
  assert(r.selectTarget(next));
  r.connect(next);
  await eventual(() => r.device().synced && first.last().run);
  const frame = first.last();
  assert.notEqual(frame.sync, before.sync);
  assert(!r.selectTarget(home));
  first.socket.send(
    JSON.stringify({ ...frame, sync: before.sync, status: "live" }),
  );
  first.socket.send(JSON.stringify({ ...frame, roomId: home, status: "live" }));
  first.socket.send(
    JSON.stringify({
      ...frame,
      boot,
      clientVersion: "1.4.0",
      sync: before.sync,
      sender: true,
    }),
  );
  await eventual(() => !r.device().synced);
  assert(!r.device().sender);
  assert.notEqual(r.device().roomStatus, "live");
  first.socket.close();
  await once(first.socket, "close");
  const legacy = connect("1.3.0");
  await eventual(() => r.device().version === "1.3.0");
  assert.equal(legacy.last().run, null);
  assert(!r.device().sender);
  legacy.socket.close();
  await once(legacy.socket, "close");
  const resumed = connect("1.4.0");
  await eventual(() => r.device().synced && resumed.last()?.run === frame.run);
  assert.equal(resumed.last().roomId, next);
  r.removeRoom(next);
  assert(r.selectTarget(home));
  await eventual(
    () =>
      r.device().synced &&
      resumed.last().roomId === home &&
      !resumed.last().run,
  );
  resumed.socket.close();
  await once(resumed.socket, "close");
  console.log(
    "PASS room validation, isolation, downgrade, stale frames, switching and resuming",
  );
} finally {
  r.close();
  await rmdir(dir);
}
