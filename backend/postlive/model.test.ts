import { test } from "node:test";
import assert from "node:assert/strict";
import { completeJSON, validateSummary } from "./model.ts";
test("model transport bounds input, redacts phone text, preserves IDs, and validates evidence", async () => {
  const prev = process.env.ARK_API_KEY,
    allow = process.env.TIDE_POSTLIVE_ALLOW_MODEL;
  process.env.ARK_API_KEY = "test-only-not-a-credential";
  process.env.TIDE_POSTLIVE_ALLOW_MODEL = "1";
  try {
    const id = "12345678-1234-1234-1234-123456789012";
    let calls = 0;
    const fake = async (_url: any, init: any) => {
      calls++;
      const payload = JSON.parse(init.body),
        content = JSON.parse(payload.messages[1].content);
      assert.equal(content.id, id);
      assert.equal(content.atMs, 12345678);
      assert.equal(content.text, "联系[隐去]");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 20, completion_tokens: 3 },
          model: "mock",
        }),
        { status: 200 },
      );
    };
    assert.deepEqual(
      (
        await completeJSON(
          "test",
          { id, atMs: 12345678, text: "联系13800138000" },
          fake as typeof fetch,
        )
      ).value,
      { ok: true },
    );
    const qid = "q:123456789:0";
    const batch = {
      transcripts: [
        { id, text: "一号是双人餐" },
        { id: qid, text: "几个人？", quotes: [{ id, quote: "双人餐" }] },
      ],
    };
    const reply = async (_url: any, init: any) => {
      const rows = JSON.parse(
        JSON.parse(init.body).messages[1].content,
      ).transcripts;
      assert.deepEqual(
        rows.map((x: any) => x.id),
        ["T1", "Q2"],
      );
      assert.equal(rows[1].quotes[0].id, "T1");
      assert.equal(init.body.includes(id), false);
      const summary = {
        overview: "双人餐",
        findings: [{ text: "说明了人数", evidence: ["T1", "Q2"] }],
        recommendations: [],
      };
      return Response.json({
        choices: [{ message: { content: JSON.stringify(summary) } }],
      });
    };
    const response = await completeJSON("review", batch, reply as typeof fetch);
    const checked = validateSummary(response.value, new Set([id, qid]));
    assert.deepEqual(checked.findings[0].evidence, [id, qid]);
    assert.equal(batch.transcripts[0].id, id);
    const bad = await completeJSON("review", batch, async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                overview: "无效",
                findings: [{ text: "错引", evidence: ["T99"] }],
                recommendations: [],
              }),
            },
          },
        ],
      }),
    );
    assert.throws(
      () => validateSummary(bad.value, new Set([id, qid])),
      /引用不在本批证据/,
    );
    await assert.rejects(() =>
      completeJSON("test", { text: "a".repeat(19000) }, fake as typeof fetch),
    );
    assert.equal(calls, 1);
    await assert.rejects(() =>
      completeJSON(
        "test",
        {},
        (async () =>
          new Response("unavailable", { status: 503 })) as typeof fetch,
      ),
    );
    await assert.rejects(() =>
      completeJSON(
        "test",
        {},
        (async () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: "not json" } }] }),
          )) as typeof fetch,
      ),
    );
    assert.throws(() =>
      validateSummary(
        {
          overview: "x",
          findings: [{ text: "无依据", evidence: ["missing"] }],
          recommendations: [],
        },
        new Set([id]),
      ),
    );
  } finally {
    if (prev === undefined) delete process.env.ARK_API_KEY;
    else process.env.ARK_API_KEY = prev;
    if (allow === undefined) delete process.env.TIDE_POSTLIVE_ALLOW_MODEL;
    else process.env.TIDE_POSTLIVE_ALLOW_MODEL = allow;
  }
});

test("a question ID cannot authorize unverified commercial promises in next-session advice", () => {
  const evidence = ["q:1:0"];
  const report = validateSummary(
    {
      overview: "被问到停车、打包与套餐价格",
      findings: [],
      recommendations: [
        { text: "可直接口播：“到店消费可免费停车哦”", evidence },
        { text: "所有套餐都支持到店自提打包，打包不额外收费", evidence },
        { text: "二号餐人均才几十，比单点划算很多", evidence },
        {
          text: "开播前核实停车收费规则，下场统计同类问题的回应率。",
          evidence,
        },
      ],
    },
    new Set(evidence),
  );
  for (const item of report.recommendations.slice(0, 3)) {
    assert.match(item.text, /系统核对提示/);
    assert.doesNotMatch(item.text, /免费停车|自提打包|比单点/);
    assert.deepEqual(item.evidence, evidence);
  }
  assert.match(report.recommendations[3].text, /^开播前核实/);
});
