import { test } from "node:test";
import assert from "node:assert/strict";
import { completeReviewJSON, reviewModel } from "./review-model.ts";
import { validateSummary } from "./model.ts";

test("DeepSeek post-live uses Ark Responses and checks evidence before publishing", async (t) => {
  const prev = {
    key: process.env.ARK_API_KEY,
    allow: process.env.TIDE_POSTLIVE_ALLOW_MODEL,
  };
  t.after(() => {
    if (prev.key === undefined) delete process.env.ARK_API_KEY;
    else process.env.ARK_API_KEY = prev.key;
    if (prev.allow === undefined) delete process.env.TIDE_POSTLIVE_ALLOW_MODEL;
    else process.env.TIDE_POSTLIVE_ALLOW_MODEL = prev.allow;
  });
  process.env.ARK_API_KEY = "test-only";
  process.env.TIDE_POSTLIVE_ALLOW_MODEL = "1";
  const id = "12345678-1234-1234-1234-123456789012";
  const input = {
    transcripts: [
      { id, text: "联系电话13800138000" },
      { id: "q:45:0", text: "几点开门" },
    ],
  };
  const reply = (value: any) =>
    Response.json({
      status: "completed",
      model: reviewModel,
      output: [
        { type: "reasoning", summary: [] },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: JSON.stringify(value) }],
        },
      ],
      usage: { input_tokens: 73, output_tokens: 19 },
    });
  const summary = {
    overview: "营业时间",
    findings: [{ focus: "观众需求", text: "询问营业时间", evidence: ["Q2"] }],
    recommendations: [],
  };
  const good = await completeReviewJSON("review", input, async (url, init) => {
    assert.equal(url, "https://ark.cn-beijing.volces.com/api/v3/responses");
    const b = JSON.parse(String(init?.body));
    assert.equal(b.model, "deepseek-v4-1-flash-economy-261017");
    assert.equal(b.max_output_tokens, 6144);
    assert.equal(b.tools, undefined);
    assert.equal(b.store, false);
    assert.equal(b.stream, false);
    assert.equal(b.text.format.type, "json_object");
    const rows = JSON.parse(b.input[1].content[0].text).transcripts;
    assert.deepEqual(
      rows.map((e: any) => e.id),
      ["T1", "Q2"],
    );
    assert.equal(rows[0].text, "联系电话[隐去]");
    return reply(summary);
  });
  assert.equal(good.usage.outputTokens, 19);
  assert.equal(good.usage.inputTokens, 73);
  assert.equal(
    validateSummary(good.value, new Set(["q:45:0"])).findings[0].evidence[0],
    "q:45:0",
  );
  assert.equal(input.transcripts[0].id, id);
  const match = await completeReviewJSON(
    "match",
    { questions: [{ segments: [{ id }] }] },
    async () =>
      reply({
        matches: [{ key: "0", evidence: [{ id: "T1", quote: "你好" }] }],
      }),
  );
  assert.equal((match.value as any).matches[0].evidence[0].id, id);
  const bad = await completeReviewJSON("review", input, async () =>
    reply({ ...summary, findings: [{ text: "错引", evidence: ["Q99"] }] }),
  );
  assert.throws(
    () => validateSummary(bad.value, new Set([id])),
    /引用不在本批证据/,
  );
  await assert.rejects(
    completeReviewJSON("review", input, async () =>
      Response.json({
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      }),
    ),
    /长度限制/,
  );
  await assert.rejects(
    completeReviewJSON("review", input, async () =>
      Response.json({ status: "completed", output: [] }),
    ),
    /有效的复盘数据/,
  );
  await assert.rejects(
    completeReviewJSON(
      "review",
      input,
      async () => new Response("", { status: 429 }),
    ),
    /429/,
  );
  await assert.rejects(
    completeReviewJSON("review", input, async () =>
      Response.json({ status: "completed", model: "other", output: [] }),
    ),
    /不一致/,
  );
  process.env.TIDE_POSTLIVE_ALLOW_MODEL = "0";
  await assert.rejects(
    completeReviewJSON("review", input, async () => {
      throw Error("unexpected network");
    }),
    /未启用/,
  );
});
