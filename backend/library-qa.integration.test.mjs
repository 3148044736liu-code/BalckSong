import { createApp } from "./server.ts";
import { db } from "./workspace.ts";
import { questionStep } from "./library-qa.ts";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/);
assert(!process.env.ARK_API_KEY);
const folder = await mkdtemp(join(tmpdir(), "tide-qa-http-"));
process.env.TIDE_POSTLIVE_DATA = folder;
const server = createApp(); await new Promise(r => server.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + server.address().port + "/workspace";
function client() {
  let cookie = "";
  return async (action, data = {}, code = 200) => {
    const r = await fetch(url, { method: "POST", headers: { "x-tide": "1", "content-type": "application/json", cookie }, body: JSON.stringify({ action, request: crypto.randomUUID(), ...data }) });
    cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    assert.equal(r.status, code, action);
    return r.json();
  };
}
try {
  const a = client(), b = client();
  const wa = (await a("open")).workspace, wb = (await b("open")).workspace;
  const fixture = { category: "套餐", name: "隔离验收套餐", detail: "两个成人使用，周末无需预约。", price: "168", expiry: "2099-12-31" };
  const item = (await a("save", fixture)).items.find(x => x.name === fixture.name);
  const ask = { workspace: wa, scope: "merchant", question: "套餐多少钱？", consent: true };
  const job = await a("libraryAsk", ask, 202);
  await b("libraryAnswer", { workspace: wb, scope: "merchant", job: job.id }, 400);
  await b("libraryAsk", ask, 400);
  let calls = 0;
  await questionStep(undefined, async (_instruction, input) => {
    calls++; assert(input.sources.every(x => x.id === item.id));
    return { value: { status: "answered", passages: [{ id: item.id, quote: input.sources[0].text.match(/价格：[^\n]+/)[0] }] }, usage: { model: "mock-fixture" } };
  });
  let result = await a("libraryAnswer", { workspace: wa, scope: "merchant", job: job.id });
  assert.match(result.answer.passages[0].quote, /^价格：168(?:\.00)?元$/);
  await a("save", { ...fixture, id: item.id, price: "188" });
  result = await a("libraryAnswer", { workspace: wa, scope: "merchant", job: job.id });
  assert.equal(result.state, "stale"); assert.equal(result.answer, undefined);
  await a("libraryAsk", { ...ask, scope: "invalid" }, 400);
  assert.equal(calls, 1);
  console.log("PASS actual workspace HTTP auth, isolated database reads, exact citation, edit invalidation, invalid scope; mock model only");
} finally { await new Promise(r => server.close(r)); await db.end(); await rm(folder, { recursive: true, force: true }); }
