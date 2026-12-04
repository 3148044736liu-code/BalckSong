import { test } from "node:test";
import assert from "node:assert/strict";
import { dusk, opportunity } from "./weather.ts";
import { diagnose } from "./diagnose.ts";
test("sunset time zone, rollover, weak and incomplete forecasts", () => {
  const now = Date.parse("2026-12-04T18:00:00+08:00");
  const data = {
    updated: new Date(now).toISOString(),
    timezone: "Asia/Shanghai",
    daily: {
      time: ["2026-12-04", "2026-12-05"],
      sunset: ["2026-12-04T17:59", "2026-12-05T17:58"],
      sunrise: ["2026-12-04T07:00", "2026-12-05T07:01"],
    },
    hourly: {
      time: ["2026-12-05T18:00"],
      temperature_2m: [28],
      cloud_cover: [40],
      precipitation_probability: [10],
      visibility: [14000],
      wind_speed_10m: [8],
    },
  };
  const slot = opportunity(data, now);
  assert.equal(slot.start, "17:28");
  assert.equal(slot.day, "2026-12-05");
  assert.equal(slot.confidence, "中");
  assert.equal(dusk(40, 70, 10000).scene, "室内探店");
  assert.throws(() => dusk(null, 10, 500));
  assert.throws(() => opportunity(data, now + 4 * 3600000));
});
test("diagnostic evidence, queue, stale records", () => {
  const now = Date.now(),
    occurred = new Date(now).toISOString();
  const events = [100, 88, 75].map((online) => ({
    occurred,
    kind: "room",
    payload: { online },
  }));
  events.push({ occurred, kind: "speech", payload: { content: "介绍产品" } });
  assert.match(diagnose(events, now).guess, /下降/);
  for (let i = 0; i < 2; i++)
    events.push({ kind: "chat", occurred, payload: { intent: "交通" } });
  assert.match(diagnose(events, now).action, /交通/);
  assert.equal(diagnose(events, now + 301000).highlight, false);
  assert.equal(diagnose(events.slice(0, 1), now).highlight, false);
});
