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
