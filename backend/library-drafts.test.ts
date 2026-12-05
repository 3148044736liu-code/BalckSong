import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftRequest, draftStep, validateSections } from "./library-drafts.ts";
import {
  splitText,
  assemble,
  localSections,
  libraryFor,
} from "../web/lib/library.ts";
const text =
  "停车指引：请按现场指引停车。收费以公示为准。\n鱼市时间：以船期为准。";
const parts = splitText(text);
const body = {
  action: "libraryDraft",
  target: "village",
  parts,
  consent: true,
};
test("bound drafts are isolated, idempotent and claimed once even by concurrent workers", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-unit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const job = await draftRequest("owner", body, root);
  assert.equal(job.id, (await draftRequest("owner", body, root)).id);
  const query = { action: "libraryStatus", job: job.id };
  await assert.rejects(draftRequest("other", query, root));
  await assert.rejects(
    draftRequest("owner", { ...body, consent: false }, root),
  );
  await assert.rejects(
    draftRequest("owner", { ...body, target: "platform" }, root),
  );
  let calls = 0;
  const complete = async () => {
    calls++;
    return {
      value: {
        sections: [
          { start: 1, title: "停车指引" },
          { start: 3, title: "鱼市时间" },
        ],
      },
      usage: {
        inputTokens: 10,
        outputTokens: 3,
        model: "mock",
        ms: 4,
        promptVersion: "mock",
      },
    };
  };
  await Promise.all([draftStep(root, complete), draftStep(root, complete)]);
  const result = await draftRequest("owner", query, root);
  assert.equal(result.state, "ready");
  assert.equal(calls, 1);
  assert(!("parts" in result));
  const rows = assemble(parts, result.sections!, "village");
  assert.equal(
    rows
      .map((x) => x.detail)
      .join("")
      .replace(/\s/g, ""),
    text.replace(/\s/g, ""),
  );
  assert.equal(rows.length, 2);
});
test("reject fabricated fields, excessive input and cancelled jobs; never retry failures", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-unit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(
    draftRequest("x", { ...body, parts: ["一".repeat(961)] }, root),
  );
  for (const sections of [
    [],
    [{ start: 2, title: "x" }],
    [{ start: 1, title: "100元" }],
    [
      { start: 1, title: "a" },
      { start: 1, title: "b" },
    ],
  ]) {
    assert.throws(() => validateSections({ sections }, parts));
  }
  const job = await draftRequest("a", body, root);
  assert.equal(
    (await draftRequest("a", { action: "libraryCancel", job: job.id }, root))
      .state,
    "cancelled",
  );
  let calls = 0;
  const failed = async () => {
    calls++;
    throw Error("offline");
  };
  assert.equal(await draftStep(root, failed), false);
  const other = await draftRequest("b", body, root);
  await draftStep(root, failed);
  await draftStep(root, failed);
  assert.equal(
    (await draftRequest("b", { action: "libraryStatus", job: other.id }, root))
      .state,
    "unknown",
  );
  assert.equal(calls, 1);
});
test("merchant price, link, expiry and long pasted text keep source and target", () => {
  const src =
    "第1号链接｜双人套餐 价格：168\n仅限堂食，有效期至2028年9月1日。\n第2号链接｜多人套餐 价格：268\n含调料。";
  const lines = splitText(src);
  const rows = assemble(lines, localSections(lines), "merchant");
  assert.deepEqual(
    rows.map((x) => [x.link, x.price, x.expiry]),
    [
      ["1", "168", "2028-09-01"],
      ["2", "268", ""],
    ],
  );
  assert.equal(assemble(lines, localSections(lines), "service")[0].price, "");
  const long = "甲".repeat(12000),
    chunks = splitText(long);
  assert.equal(
    assemble(chunks, [{ start: 1, title: "原文" }], "village")
      .map((x) => x.detail)
      .join(""),
    long,
  );
  assert.throws(() => splitText(long + "一"));
  assert.equal(libraryFor("服务话术"), "service");
  assert.equal(libraryFor("村庄资料"), "village");
  assert.equal(libraryFor("套餐"), "merchant");
});
