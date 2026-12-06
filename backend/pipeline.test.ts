import { test } from "node:test";
import assert from "node:assert/strict";
import { pipeline, subscribe, type TideEvent } from "./pipeline.ts";
import { createApp, replay } from "./server.ts";
const scope = {
  merchant_id: "m",
  session_id: "s",
  roomId: "room-1",
  simulated: false,
};
const event = {
  type: "chat",
  id: "id1",
  roomId: "room-1",
  ts: Date.now(),
  platform: "douyin",
  data: { content: "两个人多少钱？" },
};
test("room isolation, validation, duplicates and independent sessions", () => {
  const events: TideEvent[] = [];
  const push = pipeline(scope, (e) => events.push(e));
  for (const raw of [
    null,
    {},
    { ...event, roomId: "room-2" },
    { ...event, data: { content: "[比心]" } },
    { ...event, ts: NaN },
    { ...event, type: "room", data: { total: -1 } },
    event,
    event,
  ])
    push(raw);
  assert.equal(events.length, 1);
  assert.equal(events[0].simulated, false);
  assert.equal(events[0].type, "chat");
  assert.equal(events[0].intent, "价格");
  assert.doesNotMatch(events[0].reply, /\d/);
  pipeline({ ...scope, session_id: "s2" }, (e) => events.push(e))(event);
  assert.equal(events[1].session_id, "s2");
  push({ ...event, id: "0", type: "room", data: { total: 0 } });
  assert.equal(events[2].type, "room");
  assert.equal(events[2].online, 0);
});
test("demo SSE resumes after the supplied event without repeats", async () => {
  const app = createApp(5);
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  try {
    const address = app.address();
    assert.ok(address && typeof address === "object");
    const url = "http://127.0.0.1:" + address.port;
    const response = await fetch(url + "/demo/events", {
      headers: { "last-event-id": "5" },
    });
    const body = await response.text();
    assert.deepEqual(
      [...body.matchAll(/^id: (\d+)/gm)].map((m) => +m[1]),
      [6, 7, 8, 9, 10, 11, 12],
    );
    assert.match(body, /event: complete/);
    assert.equal((await fetch(url + "/demo/events?roomId=x")).status, 404);
    assert.equal((await fetch(url + "/readyz")).status, 204);
    assert.equal(replay().filter((e) => e.simulated).length, 12);
  } finally {
    app.close();
  }
});
