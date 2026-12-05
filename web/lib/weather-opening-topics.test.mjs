import assert from "node:assert/strict";
import test from "node:test";
import { cameraCue, openingTopics } from "./weather-opening-topics.ts";

const day = "2026-12-05";
const knowledge = [
  { id: "sea", name: "海边观景平台", category: "设施", detail: "沿海户外路线", valid: true, expiry: day },
  { id: "inside", name: "雨天室内包厢", category: "服务", detail: "室内座位安排", valid: true },
  { id: "closed", name: "室内休息区", category: "服务", detail: "室内临时休息", valid: false },
  { id: "expired", name: "室内体验", category: "服务", detail: "雨天使用", valid: true, expiry: "2026-12-04" },
  { id: "night", name: "店门口夜间照明", category: "门店", detail: "", valid: true },
];

test("rain and sunshine lead to different phrases and valid knowledge", () => {
  const rainy = openingTopics({ label: "室内探店", theme: "rain", knowledge, day });
  const sunny = openingTopics({ label: "户外看夕阳", theme: "clear", knowledge, day });
  assert.equal(rainy.prompts.length, 8);
  assert.ok(rainy.prompts.includes("室内配套"));
  assert.ok(rainy.prompts.includes("避雨动线"));
  assert.deepEqual(rainy.matches.map(item => item.id), ["inside"]);
  assert.equal(sunny.prompts.length, 8);
  assert.ok(sunny.prompts.includes("大海"));
  assert.ok(sunny.prompts.includes("阳光"));
  assert.deepEqual(sunny.matches.map(item => item.id), ["sea"]);
});

test("night, missing, and history use their own context", () => {
  const input = { theme: "clear", knowledge, day };
  assert.deepEqual(openingTopics({ ...input, label: "夜间探店" }).matches.map(item => item.id), ["night"]);
  assert.deepEqual(openingTopics({ ...input, label: "历史时段" }), { prompts: [], matches: [] });
  assert.deepEqual(openingTopics({ ...input, label: "镜头建议暂无" }), { prompts: [], matches: [] });
});

test("camera cues give a concise action for each scene", () => {
  assert.match(cameraCue("室内探店", "rain"), /室内/);
  assert.match(cameraCue("户外看夕阳", "clear"), /海面/);
  assert.match(cameraCue("夜间探店", "clear"), /入口/);
  assert.equal(cameraCue("镜头建议暂无", "unknown"), "");
});
