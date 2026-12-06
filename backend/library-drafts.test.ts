import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  draftRequest,
  draftStep,
  validateSections,
  materializeDraft,
} from "./library-drafts.ts";
import {
  splitText,
  assemble,
  libraryFor,
  isSampleText,
  uniqueDrafts,
  salePrice,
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
test("workspace drafts are isolated, idempotent and claimed once even by concurrent workers", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-unit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const job = await draftRequest("owner", body, root);
  assert.equal(job.id, (await draftRequest("owner", body, root)).id);
  const query = { action: "libraryStatus", job: job.id };
  await assert.rejects(
    materializeDraft("owner", { ...body, job: job.id }, root),
  );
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
  const commit = { job: job.id, target: "village", parts };
  const { rows } = await materializeDraft("owner", commit, root);
  await assert.rejects(materializeDraft("other", commit, root));
  await assert.rejects(
    materializeDraft("owner", { ...commit, target: "merchant" }, root),
  );
  await assert.rejects(
    materializeDraft("owner", { ...commit, parts: ["新原文"] }, root),
  );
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
  const rows = assemble(lines, [{ start: 1, title: "商品信息" }], "merchant");
  assert.deepEqual(
    rows.map((x) => [x.link, x.price, x.expiry]),
    [
      ["1", "168", "2028-09-01"],
      ["2", "268", ""],
    ],
  );
  assert.equal(
    assemble(lines, [{ start: 1, title: "商品信息" }], "service")[0].price,
    "",
  );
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

test("a structured paste keeps product details and question-answer pairs intact", () => {
  const original = `# 示例餐厅
**一、基本信息**
- 每天营业
**二、特色套餐**
套餐A：双人套餐
- 原价：100元
- 直播优惠价：80元
- 周末可用。
套餐B：家庭套餐
- 原价：200元
- 直播优惠价：160元
- 周末可用。
**三、使用规则**
1. 购买后30天内有效。
2. 提前预约。
**四、常见问题**
Q：有包间吗？
A：请到店咨询。
Q：周末能用吗？
A：周末可用。
*注：以上资料均为虚构，仅供功能测试。*`;
  assert.ok(isSampleText(original));
  assert.equal(isSampleText("门店每天营业。"), false);
  const parts = splitText(original);
  for (const sections of [
    [{ start: 1, title: "门店简介" }],
    parts.map((_, i) => ({ start: i + 1, title: "拆散的标题" })),
  ]) {
    const drafts = assemble(parts, sections, "merchant", true);
    assert.equal(drafts.length, 6);
    assert.deepEqual(
      drafts.filter((x) => x.price).map((x) => x.price),
      ["80", "160"],
    );
    assert.ok(
      drafts
        .slice(1, 3)
        .every((x) => x.detail.includes("周末可用") && !x.expiry),
    );
    assert.ok(
      drafts
        .slice(-2)
        .every((x) => x.detail.includes("Q：") && x.detail.includes("A：")),
    );
    assert.equal(
      drafts
        .map((x) => x.detail)
        .join("")
        .replace(/\s/g, ""),
      original.replace(/\s/g, ""),
    );
    assert.equal(uniqueDrafts([...drafts, drafts[1]]).merged, 1);
    assert.equal(
      uniqueDrafts([drafts[1], { ...drafts[1], price: "81" }]).merged,
      0,
    );
  }
  assert.equal(salePrice("原价：100元", "商品"), "");
  assert.equal(salePrice("价格：60至120元", "商品"), "");
  assert.equal(salePrice("优惠价：80元，优惠价：81元", "商品"), "");
});
test("honour the model on free text and intact structured topics", () => {
  const lines = splitText(
    "一、基本信息\n每日营业。\n二、场地服务\n可借用桌椅。",
  );
  const groups = [
    { start: 1, title: "开放时间" },
    { start: 3, title: "可用设施" },
  ];
  assert.deepEqual(
    assemble(lines, groups, "merchant", true).map((r) => r.name),
    ["开放时间", "可用设施"],
  );
  assert.equal(
    assemble(
      ["民宿设有阅读角。"],
      [{ start: 1, title: "阅读空间" }],
      "merchant",
      true,
    )[0].name,
    "阅读空间",
  );
});
