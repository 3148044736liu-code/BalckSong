import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "./report.ts";

test("report samples preserve early extrema and evidence across fetch boundaries", async () => {
  const rows = Array.from({ length: 602 }, (_, i) => ({
    at: new Date(i * 1000),
    kind: "room",
    payload: { online: i === 3 ? 999 : i === 5 ? 0 : 3 },
    total: 601,
  }));
  rows[512] = {
    kind: "chat",
    payload: { content: "价格？", intent: "价格" },
    at: new Date(512000),
    answered: false,
  };
  // Place the peak just before the next batch.
  rows[511].payload.online = 1000;
  const c = {
    query: async (sql) =>
      sql.startsWith("FETCH") ? { rows: rows.splice(0, 512) } : {},
  };
  const report = await buildReport(c, "test");
  assert.equal(report.samples, 601);
  assert.equal(report.intents[0].examples[0].text, "价格？");
  assert.equal(report.intents[0].examples[0].at, 512000);
  assert.equal(report.intents[0].count, 1);
  assert.equal(report.answered, 0);
  assert.equal(report.series[report.peak].online, 1000);
  assert.equal(report.series[report.peak].comment.text, "价格？");
  assert.equal(report.series[report.low].index, 5);
  assert.equal(report.series[report.low].comment, undefined);
  assert.equal(report.series.at(-1).index, 600);
  assert(report.series.length <= 183);
});
