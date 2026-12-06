import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, labels, type Context } from "../agent.ts";
import { writeSceneReply } from "../agent-worker.ts";
import { dialogue } from "../dialogue.ts";
import { complete, validate } from "../doubao.ts";
import { readScene, sceneInput } from "../scene-reply.ts";
import { addressViewer, welcomeLine } from "../voice-policy.ts";

const viewer = "测试海星";
const options = { merchant: true, common: false, ai: true, voiceUnit: "米" };
const items = [{
  id: "fixture-pear",
  name: "1号｜模拟梨汤",
  category: "套餐",
  detail: "雪梨、冰糖",
  price: "31",
  updated: new Date(0),
  valid: true,
  spec: { aliases: ["梨汤"], link: 1, people: [2], flavor: "清甜" },
}];
const knowledge = {
  items, options, version: "fixture", weather: undefined, allowed: true,
  simulationItems: [], pendingItems: [],
};
const event = { greetingSeed: "fixture-event" };
const rules = (q: string, context: Context = event) =>
  analyze(q, items, options, context);

function rendered(answer: { reply: string; brief: string }, previous = false) {
  return [answer.reply, answer.brief].map((line) => {
    const first = addressViewer(line, viewer, previous);
    assert.equal(addressViewer(first, viewer, previous), first);
    assert.equal(addressViewer(line, viewer, previous), first);
    return first;
  });
}

async function worker(
  q: string,
  reply: string,
  scene = "意向客户",
  intents = ["价格"],
  sources: number[] = [1],
) {
  let calls = 0;
  const answer = await writeSceneReply(
    knowledge, { content: q, context: event, nickname: viewer }, async (_, init) => {
      calls++;
      const messages = JSON.parse(String(init?.body)).messages;
      assert.doesNotMatch(messages[1].content, /测试海星/);
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ scene, intents, reply, sources }) } }],
        usage: { prompt_tokens: 20, completion_tokens: 10 },
      });
    },
  );
  assert.equal(calls, 1);
  assert.equal(answer.usage.outputTokens, 10);
  return answer;
}

test("only a welcome can use a safe name; the event and older text-only seeds are stable", () => {
  assert.deepEqual(rendered(rules("第一次来")), Array(2).fill("欢迎测试海星来到直播间，想了解什么尽管问。"));
  assert.equal(rules("晚上好").reply, "晚上好呀！");
  assert.equal(rules("来了").reply, "来啦，欢迎！");
  for (const context of [event, {}]) {
    const first = rendered(rules("你好呀", context));
    for (let i = 0; i < 10; i++) assert.deepEqual(rendered(rules("你好呀", context)), first);
    assert.doesNotMatch(first.join(""), /套餐|菜|天气/);
  }
  for (const name of [undefined, "", "观众", "匿名用户", "用户1234", "＊*＊", "海星12345678", "<观众>"]) {
    assert.equal(addressViewer(welcomeLine, name, false), welcomeLine);
  }
  assert.equal(addressViewer(welcomeLine, viewer, true), welcomeLine);
});

test("both display fields handle saved salutations literally and preserve the rest of the line", () => {
  const name = "海.星*";
  const body = "亲子活动的时间需要核实。";
  for (const line of [body, name + "您好，" + body, "您好！" + name + "，亲，" + body]) {
    for (const previous of [false, true]) {
      const first = addressViewer(line, name, previous);
      assert.equal(first, body);
      assert.equal(addressViewer(first, name, previous), first);
    }
  }
  assert.equal(addressViewer("资料里写着“您好”。", viewer, false), "资料里写着“您好”。");
});

test("price, aftersales, a reported complaint and weather open with the subject at hand", () => {
  const price = rules("你好，1号多少钱");
  assert.deepEqual(rendered(price), ["1号当前标价31米。", "1号当前标价31米。"]);
  assert.equal(price.groupKey, rules("一号多少钱", { greetingSeed: "another-event" }).groupKey);
  for (const [q, expected] of [
    ["买了退不了", /订单页.*客服.*私信/],
    ["很难吃", /^很抱歉.*平台私信/],
    ["听说很难吃", /^谢谢您直接问.*听说/],
    ["今天晒不晒", /^暂未查到.*预报/],
    ["9号多少钱", /标价还没核实/],
  ] as const) {
    for (const line of rendered(rules(q))) {
      assert.match(line, expected);
      assert.doesNotMatch(line, /测试海星|您好|^亲[，。]|模拟梨汤|31米/);
    }
  }
  const unnamed = analyze("梨汤多少钱", [{ ...items[0], name: "梨汤", spec: null }], options);
  assert.equal(unnamed.brief, "梨汤当前标价31米。");
  const expired = analyze("1号多少钱", [{ ...items[0], valid: false }], options);
  assert.doesNotMatch(expired.brief, /31|梨汤/);
});

test("a follow-up uses the current price and keeps the uncertainty about discounts in both forms", () => {
  const q = "核实了吗";
  const prior = { event_id: "fixture-before", payload: { ...rules("1号多少钱"), content: "1号多少钱" } };
  const context = dialogue(q, [prior], items);
  const answer = rules(q, context);
  assert.notEqual(answer.reply, answer.brief);
  for (const line of rendered(answer, true)) {
    assert.match(line, /1号.*31米/);
    assert.match(line, /优惠.*商品页/);
    assert.doesNotMatch(line, /测试海星|您好/);
  }
  const choice = analyze("1号多少钱", items, options, event, { intents: ["价格"], style: "口语", follow: 0 });
  assert.equal(choice.reply, "1号链接现在标的是31米。");
});

test("the scene model can speak naturally using a cited item, or simply state its price", async () => {
  for (const line of ["您问的1号，现在是31米。", "1号模拟梨汤，标价是31米。"]) {
    const answer = await worker("1号多少钱", "您好，" + line);
    assert.equal(answer.voiceRoute, "豆包撰写");
    assert.deepEqual(rendered(answer), [line, line]);
    assert.equal(answer.evidenceDraft, "1号当前标价31米。");
  }
});

test("an invented item at the right price, a made-up offer, a guessed name or an empty greeting falls back", async () => {
  for (const line of [
    "1号龙虾套餐31米。", "1号当前标价31米，买一送一。", "1号当前标价39米。",
    "小海豹您好，1号31米。", "【昵称】，1号31米。", "您好！",
  ]) {
    const answer = await worker("1号多少钱", line);
    assert.equal(answer.voiceRoute, "豆包已调用 · 采用核实话术");
    assert.deepEqual(rendered(answer), Array(2).fill("1号当前标价31米。"));
  }
  const decimalItems = [{ ...items[0], price: "31.50" }];
  const price = analyze("1号多少钱", decimalItems, options);
  const decimal = sceneInput("1号多少钱", price, event, decimalItems, options);
  assert.equal(readScene(JSON.stringify({
    scene: "意向客户", intents: ["价格"], reply: "1号现在是31.5米。", sources: [1],
  }), decimal, labels).validated, true);
  const q = "9号多少钱";
  const packet = sceneInput(q, rules(q), event, items, options);
  const read = (reply: string) => readScene(JSON.stringify({
    scene: "意向客户", intents: ["价格"], reply, sources: [],
  }), packet, labels);
  assert.equal(read("资料还要核实，可以先点龙虾套餐。").validated, false);
  assert.equal(read("这条链接卖多少钱，还得等门店确认。").validated, true);
});

test("long model speech keeps a complete short response; reclassification never resurrects a sales draft", async () => {
  const q = "买了退不了";
  const long = "遇到这样的订单问题确实着急。您可以从平台订单页找到店铺客服，私下说一下是在哪一步遇到了困难。订单信息留在私信里就好，公屏上不用发。需要核对订单的地方可以接着在同一个客服对话里问。";
  assert.ok([...long].length > 80);
  const answer = await worker(q, long, "负面反馈", ["售后"], []);
  assert.equal(answer.voiceRoute, "豆包撰写");
  assert.deepEqual(rendered(answer), [long, rules(q).brief]);
  assert.match(answer.brief, /订单页.*私信/);
  const changed = await worker("1号多少钱", "保证退款。", "负面反馈", ["服务反馈"], []);
  assert.equal(changed.scene, "负面反馈");
  assert.deepEqual(rendered(changed), Array(2).fill(changed.reply));
  assert.match(changed.brief, /平台私信/);
  assert.doesNotMatch(changed.brief, /1号|31米/);
});

test("legacy fact, pattern and feedback routes also return the body without a forced salutation", async () => {
  const fact = "1号当前标价31米。";
  const make = (speech: string, pattern = "") => JSON.stringify({ intents: ["价格"], speech, pattern });
  assert.equal(validate(make("您好，" + fact), [], fact).reply, fact);
  assert.equal(validate(make("", "您好，{1b}"), [], fact).reply, "1号链接现在标的是31米。");
  assert.equal(validate(make("您好，" + fact, "{1b}"), [], fact).route, "豆包分类 · 采用资料原话");
  assert.equal(validate(make("", "新送一份{1}"), [], fact).reply, fact);
  const q = "很难吃";
  const body = "很抱歉这次没让您吃满意，方便说说是哪道菜吗？也可以在平台私信我们。";
  let calls = 0;
  const response = await complete(q, rules(q).brief, [], async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: "亲，" + body } }] });
  }, "", true);
  assert.equal(calls, 1);
  assert.equal(response.route, "豆包撰写");
  assert.equal(response.reply, body);
});
