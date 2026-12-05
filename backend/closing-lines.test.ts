import test from "node:test";
import assert from "node:assert/strict";
import { closingFor, closingLines } from "../web/lib/closing-lines.ts";

test("ten distinct scripts are selectable, stable per session, with no time dependency", () => {
  assert.equal(closingLines.length, 10);
  assert.equal(new Set(closingLines.map((x) => x.text)).size, 10);
  const seen = new Set<string>();
  for (let i = 0; i < 1024; i++) {
    const id = "29d02b79-70b5-4e9a-b581-" + i.toString(16).padStart(12, "0");
    const line = closingFor(id);
    assert.ok(line.title.trim() && line.text.trim());
    assert.equal(closingFor(id).text, line.text);
    seen.add(line.text);
  }
  assert.equal(seen.size, 10);
});
