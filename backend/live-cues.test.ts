import assert from "node:assert/strict";
import test from "node:test";
import { topics, interpret } from "./live-cues.ts";
const deck = topics({ common: true, merchant: false }, []);
const fish = deck.find((t) => t.id === "market")!;
const s = {
  id: "one",
  text: "来逛鱼市想先看看渔船几点回来吗？",
  start: 32_000,
  end: 34_000,
};
const q = { event_id: "q", at: 31_000, content: "1号多少钱，适合几个人？" };
const returned = (value: unknown) => async () => ({
  value,
  usage: {} as never,
});
test("accept only grounded next lines, including verbatim model selections", async () => {
  const id = deck.indexOf(fish) + 1;
  for (const next of [[1, 2], fish.next.slice(0, 2)]) {
    assert.deepEqual(
      (await interpret(s, deck, [], returned({ topic: id, next }))).next,
      fish.next.slice(0, 2),
    );
  }
  assert(
    !(
      "next" in
      (await interpret(
        s,
        deck,
        [],
        returned({ topic: id, next: ["编造的折扣", 8] }),
      ))
    ),
  );
});
test("partial statement may start a reply, an echoed question or later chat cannot", async () => {
  const decide = returned({ reply: 1 });
  assert.equal(
    (await interpret({ ...s, text: "一号168元。" }, deck, [q], decide)).reply,
    "q",
  );
  assert(
    !(
      "reply" in
      (await interpret({ ...s, text: "一号多少钱？" }, deck, [q], decide))
    ),
  );
  assert(
    !(
      "reply" in
      (await interpret(
        { ...s, text: "一号168元。" },
        deck,
        [{ ...q, at: 35_000 }],
        decide,
      ))
    ),
  );
});
test("merchant and public scopes, prices and forecasts require active sources", () => {
  const item = {
    id: "special",
    name: "双人餐",
    category: "套餐",
    price: "168",
    valid: true,
    spec: { link: 1 },
  };
  const opted = (valid: boolean, provisional: boolean) =>
    topics({ common: false, merchant: true, voiceUnit: "米" }, [
      { ...item, valid, spec: { link: 1, provisional } },
    ]);
  assert(
    opted(true, false)
      .find((t) => t.id === "menu-special")
      ?.next[0].includes("168米"),
  );
  for (const cards of [
    opted(false, false),
    opted(true, true),
    topics({ common: false, merchant: false }, [item]),
  ]) {
    assert(
      cards.every(
        (t) =>
          !t.id.startsWith("menu") && t.id !== "market" && t.id !== "weather",
      ),
    );
  }
});
