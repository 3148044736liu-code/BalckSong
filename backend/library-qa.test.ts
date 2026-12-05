import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { questionRequest, questionStep } from "./library-qa.ts";
import { sourceSnapshot, retrieve, validateAnswer } from "./library-qa-sources.ts";
const row = { id: "item-1", name: "双人套餐", category: "套餐", detail: "含半只鸡，周末可用，无需预约。", price: "168", expiry: "2099-12-31", valid: true, updated: "2026-12-05" };
const snapshot = sourceSnapshot([row], "merchant");
const ask = (question = "双人套餐多少钱？") => ({ action: "libraryAsk", scope: "merchant", question, consent: true, request: randomUUID() });
const status = (job: string) => ({ action: "libraryAnswer", scope: "merchant", job });
async function isolated(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "tide-qa-test-"));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
test("sources exclude unpublished and expired records, separate scopes and change revision", () => {
  const rows = [row, { ...row, id: "old", valid: false }, { ...row, id: "mock", category: "模拟·套餐" }, { ...row, id: "pending", category: "待核·套餐" }];
  assert.deepEqual(sourceSnapshot(rows, "merchant").sources.map(s => s.id), [row.id]);
  assert(sourceSnapshot(rows, "village").sources.every(s => s.scope === "village"));
  assert.notEqual(sourceSnapshot([{ ...row, price: "188" }], "merchant").revision, snapshot.revision);
  assert.notEqual(sourceSnapshot([], "merchant").revision, snapshot.revision);
  const source = retrieve("两人套餐多少钱？", sourceSnapshot(rows, "all").sources)[0];
  assert.equal(source.id, row.id);
});
test("evidence rejects invented prices, unknown citations and inconsistent missing answers", () => {
  const sources = snapshot.sources;
  assert.throws(() => validateAnswer({ status: "answered", passages: [{ id: row.id, quote: "价格：1元" }] }, sources));
  assert.throws(() => validateAnswer({ status: "answered", passages: [{ id: "other", quote: "168" }] }, sources));
  assert.throws(() => validateAnswer({ status: "missing", passages: [{ id: row.id, quote: "168" }] }, sources));
  assert.equal(validateAnswer({ status: "partial", passages: [{ id: row.id, quote: row.detail }] }, sources).status, "partial");
});
test("queue answers once, binds ownership, retains evidence and no original private context", () => isolated(async dir => {
  const body = ask();
  const a = await questionRequest("owner-a", body, snapshot, dir);
  assert.equal(a.state, "queued");
  assert.equal((await questionRequest("owner-a", body, snapshot, dir)).id, a.id);
  await assert.rejects(questionRequest("owner-b", status(a.id), snapshot, dir));
  let calls = 0;
  await questionStep(dir, async (_instruction, input: any) => {
    calls++; assert.equal(input.sources[0].id, row.id);
    return { value: { status: "answered", passages: [{ id: row.id, quote: "价格：168元" }] }, usage: {} as any };
  });
  const result = await questionRequest("owner-a", status(a.id), snapshot, dir);
  assert.equal(result.answer?.passages[0].quote, "价格：168元");
  assert.equal(result.revision, snapshot.revision);
  assert.equal(await questionStep(dir), false); assert.equal(calls, 1);
  const file = (await readdir(dir)).find(f => f.endsWith(".json"))!;
  assert.equal(JSON.parse(await readFile(join(dir, file), "utf8")).sources, undefined);
}));
test("empty selected library needs no model and invalid requests are rejected", () => isolated(async dir => {
  const empty = sourceSnapshot([], "merchant");
  const a = await questionRequest("empty", ask(), empty, dir);
  assert.equal(a.answer?.status, "missing");
  assert.equal(await questionStep(dir), false);
  await assert.rejects(questionRequest("long", ask("x".repeat(501)), snapshot, dir));
  await assert.rejects(questionRequest("no-consent", { ...ask(), consent: false }, snapshot, dir));
}));
test("editing or deleting sources invalidates a completed answer", () => isolated(async dir => {
  const a = await questionRequest("owner", ask(), snapshot, dir);
  await questionStep(dir, async () => ({ value: { status: "answered", passages: [{ id: row.id, quote: row.detail }] }, usage: {} as any }));
  const stale = await questionRequest("owner", status(a.id), sourceSnapshot([], "merchant"), dir);
  assert.equal(stale.state, "stale"); assert.equal(stale.answer, undefined);
}));
test("cancelling a running job prevents a late response from restoring it", () => isolated(async dir => {
  const a = await questionRequest("owner", ask(), snapshot, dir);
  let finish!: () => void, started!: () => void;
  const startedPromise = new Promise<void>(resolve => started = resolve);
  const work = questionStep(dir, async () => { started(); await new Promise<void>(resolve => finish = resolve); return { value: { status: "missing", passages: [] }, usage: {} as any }; });
  await startedPromise;
  await questionRequest("owner", { ...status(a.id), action: "libraryAskCancel" }, snapshot, dir);
  finish(); await work;
  assert.equal((await questionRequest("owner", status(a.id), snapshot, dir)).state, "cancelled");
}));
test("model failures and invalid responses fail closed without retry", () => isolated(async dir => {
  const a = await questionRequest("owner", ask(), snapshot, dir);
  await questionStep(dir, async () => { throw Error("upstream unavailable"); });
  assert.equal((await questionRequest("owner", status(a.id), snapshot, dir)).state, "failed");
  assert.equal(await questionStep(dir), false);
}));
