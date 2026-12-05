import { test } from "node:test";
import assert from "node:assert/strict";
import { packet, decode } from "./volc-stream.ts";
import { validateSpoken } from "./spoken-answer.ts";
test("stream frames handle gzip, last packet, sequence and malformed lengths", () => {
  const b = packet(
    9,
    0,
    true,
    Buffer.from(JSON.stringify({ result: { text: "1号" } })),
  );
  assert.equal(decode(b).result.text, "1号");
  const seq = Buffer.concat([b.subarray(0, 4), Buffer.alloc(4), b.subarray(4)]);
  seq[1] = 0x93;
  assert.equal(decode(seq).last, true);
  assert.throws(() => decode(seq.subarray(0, -1)), /length/);
  const last = packet(2, 2, false, Buffer.alloc(0));
  assert.equal(last[1], 0x22);
});
test("live acknowledgement needs a full identifiable answer after the question", () => {
  const rows = [
    { payload: { content: "1号多少钱，适合几个人？" }, at_ms: 500 },
    { payload: { content: "2号多少钱？" }, at_ms: 500 },
  ];
  const direct = (key: number, quote: string, previousQuote = "", at = 700) =>
    validateSpoken(
      { matches: [{ key, quote, previousQuote }] },
      rows,
      quote,
      previousQuote,
      at,
    );
  assert.equal(direct(1, "一号套餐168元，适合两个人吃。").length, 1);
  assert.equal(direct(2, "一号套餐168元。").length, 0);
  assert.equal(direct(1, "适合两个人吃。", "一号套餐168元。").length, 1);
  assert.equal(direct(1, "适合两个人吃。", "一号套餐168元。", 200).length, 0);
  for (const q of ["一号多少钱？", "待会帮您问一下", "好的", "一号套餐168元。"])
    assert.equal(direct(1, q).length, 0);
});
