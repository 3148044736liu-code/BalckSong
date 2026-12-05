import test from "node:test";
import assert from "node:assert/strict";
import { reviewReader, updating, processing } from "./review-read.ts";

test("completed reports, empty captures and final jobs stop polling", () => {
  for (const state of [
    "completed",
    "partial",
    "failed",
    "cancelled",
    "timed_out",
    "unknown",
  ])
    assert.equal(processing({ state }), false);
  assert.equal(updating({ jobs: [], recordings: [] }), false);
  assert.equal(
    updating({ jobs: [{ state: "running" }], recordings: [] }),
    true,
  );
  assert.equal(
    updating({ jobs: [], recordings: [{ state: "recording" }] }),
    true,
  );
});

test("overlapping reload, retry, preserved report and recovered notice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0,
    snapshot;
  const read = reviewReader(
    async () => {
      if (++count === 2) throw Error("连接中断");
      return { num: count };
    },
    "报告",
    (s) => (snapshot = s),
  );
  await Promise.all([read.reload(), read.reload()]);
  assert.equal(count, 1);
  await read.reload();
  assert.equal(snapshot.data.num, 1);
  assert.equal(snapshot.retrying, true);
  t.mock.timers.tick(1200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(snapshot.data.num, 3);
  assert.equal(snapshot.error, undefined);
  t.mock.timers.tick(10000);
  assert.equal(count, 3);
  read.dispose();
});

test("never retain unauthorized data or publish disposed reads", async () => {
  let snapshot,
    count = 0;
  const read = reviewReader(
    async () => {
      if (++count > 1) throw Object.assign(Error("无权读取"), { status: 403 });
      return 1;
    },
    "报告",
    (s) => (snapshot = s),
  );
  await read.reload();
  await read.reload();
  assert.equal(snapshot.data, undefined);
  assert.equal(snapshot.retrying, false);
  const last = snapshot;
  const other = reviewReader(
    async () => 1,
    "其他报告",
    (s) => (snapshot = s),
  );
  const done = other.reload();
  other.dispose();
  await done;
  assert.equal(snapshot, last);
  read.dispose();
});
