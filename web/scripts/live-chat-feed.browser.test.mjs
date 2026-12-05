import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Serve an isolated preview export entirely through intercepted browser requests.
const require = createRequire(process.env.TIDE_TEST_PLAYWRIGHT || import.meta.url);
const { chromium } = require("playwright");
const out = resolve(process.env.TIDE_TEST_WEB_OUT || fileURLToPath(new URL("../out", import.meta.url)));
const origin = "http://localhost";
const prefix = "/tide-copilot/";
const stamp = new Date().toISOString();

function viewer(id, nickname, content, props = {}) {
  return { event_id: id, kind: "chat", source: "dyhub", occurred: stamp, received: stamp,
    answered: false, payload: { nickname, content, reply: "建议 " + id, intent: "交通", ...props } };
}
function staff(id, role, content) {
  return { event_id: id, kind: "staff_chat", source: "dyhub", occurred: stamp, received: stamp,
    payload: { participantRole: role, nickname: "同名", content } };
}

test("public chat through the live workspace and repeated read snapshots", async () => {
  await stat(resolve(out, "index.html"));
  const browser = await chromium.launch({ executablePath: process.env.TIDE_TEST_CHROMIUM });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const first = { ...viewer("v0", "主播", "同一句"), delivery: "submitted" };
    const negative = viewer("v1", "AI 助手", "需要售后", { intent: "售后", scene: "负面反馈", priority: "P1" });
    const done = { ...viewer("done", "观众", "已处理的咨询"), answered: true };
    let events = [first, staff("a", "assistant", "同一句"), negative,
      staff("h", "host", "同一句"), done, { ...staff("speech", "host", "未回流的口播"), kind: "speech" }];
    let session = "fixture-one";
    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin || !url.pathname.startsWith(prefix)) return route.abort();
      const path = url.pathname.slice(prefix.length);
      if (path === "api/workspace") {
        const { action } = req.postDataJSON();
        if (!["open", "read"].includes(action)) {
          faults.push("Unexpected workspace action " + action);
          return route.abort();
        }
        return route.fulfill({ json: { workspace: "synthetic", view: session, events, items: [], plan: null,
          servicePolicy: { "合成停车资料": "测试车位", "合成预约资料": "测试预约时间" },
          sessions: [{ id: session, title: session, room: "123456", mode: "dyhub", started: stamp,
            ended: null, step: 0, stage: 0, chats: events.filter(e => e.kind === "chat").length }] } });
      }
      if (path === "api/live-cues") return route.fulfill({ json: { now: Date.now(), lastChat: Date.now(), deck: [] } });
      const file = resolve(out, path || "index.html");
      if (req.method() === "GET" && file.startsWith(out + sep) && (await stat(file).catch(() => null))?.isFile())
        return route.fulfill({ path: file });
      return route.fulfill({ status: 404 });
    });
    await page.addInitScript(() => {
      window.chatEntrances = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options) {
        if (this.matches("li[data-event-id]")) window.chatEntrances.push([this.dataset.eventId, frames[0].transform]);
        return animate.call(this, frames, options);
      };
    });
    await page.goto(origin + prefix);
    const list = page.getByRole("list", { name: "公屏消息" });
    const row = id => list.locator(`[data-event-id="${id}"]`);
    const ids = () => list.locator("[data-event-id]").evaluateAll(items => items.map(el => el.dataset.eventId));
    const chooseFilter = name => page.getByRole("radio", { name, exact: true }).click();
    const entrances = () => page.evaluate(() => window.chatEntrances);
    const reply = page.locator(".reply-copy");
    const metrics = () => page.locator(".live-traffic .metrics strong").allTextContents();
    async function poll() {
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/workspace") && r.request().postDataJSON().action === "read"),
        page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
      ]);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }

    await row("v0").waitFor();
    assert.deepEqual(await ids(), ["done", "h", "v1", "a", "v0"]);
    assert.deepEqual(await entrances(), []);
    assert.equal(await list.getByRole("button").count(), 3);
    assert.equal(await row("a").locator("strong").innerText(), "AI 助手");
    assert.equal(await row("h").locator("strong").innerText(), "主播");
    assert.equal(await list.getByText("同一句", { exact: true }).count(), 3);
    assert.doesNotMatch(await list.innerText(), /建议 v0|未回流的口播/);
    assert.deepEqual(await metrics(), ["—", "1", "2"]);
    await page.getByText("采集 3 条观众弹幕").waitFor();
    await page.locator('.reply-perch[data-alert="true"]').waitFor();
    await row("v1").getByRole("button").focus();
    await page.keyboard.press("Enter");
    assert.equal(await reply.innerText(), "建议 v1");
    await row("h").click();
    assert.equal(await reply.innerText(), "建议 v1");

    const repeated = viewer("v2", "同名", "同一句", { intent: "互动" });
    const late = staff("a2", "assistant", first.payload.reply);
    events = [...events, repeated, late];
    await poll();
    await row("a2").waitFor();
    const expected = [["a2", "translateX(14px)"], ["v2", "translateX(-14px)"]];
    assert.deepEqual(await entrances(), expected);
    // Slide the snapshot window, move the selected viewer's index and correct a nickname.
    events = [...events.slice(1, -1), { ...late, payload: { ...late.payload, nickname: "已校正昵称" } }];
    await poll();
    await row("a2").getByText("已校正昵称").waitFor();
    assert.equal(await row("v1").getByRole("button").getAttribute("aria-pressed"), "true");
    assert.equal(await reply.innerText(), "建议 v1");
    assert.deepEqual(await entrances(), expected);
    await page.getByRole("button", { name: "打开鱼多多助手", exact: true }).click();
    const helper = page.getByRole("dialog", { name: "鱼多多" });
    await helper.getByRole("button", { name: "这条怎么回？" }).click();
    assert.equal(await helper.getByRole("status").innerText(), "建议 v1");
    await helper.getByRole("button", { name: "关闭助手" }).click();
    for (const [filter, visible] of [["优先 1", ["v1"]], ["已回答", ["done"]], ["待回答 1", ["v1"]]]) {
      await chooseFilter(filter);
      assert.deepEqual(await ids(), visible);
    }
    const long = staff("waiting", undefined, "长文本" + "x".repeat(350));
    long.payload.nickname = "n".repeat(100);
    events = [...events, long];
    await poll();
    await chooseFilter("全部");
    assert.equal(await row("waiting").locator("strong").innerText(), "工作人员");
    await poll();
    assert.deepEqual(await entrances(), expected);

    for (const [width, height] of [[1920, 1080], [1280, 720], [375, 812], [320, 640]]) {
      await page.setViewportSize({ width, height });
      if (width < 960) await page.getByRole("button", { name: "弹幕", exact: true }).click();
      const viewerBox = await row("v1").boundingBox();
      const staffBox = await row("waiting").boundingBox();
      assert.ok(staffBox.x > viewerBox.x + 8 && staffBox.x + staffBox.width > viewerBox.x + viewerBox.width + 8, "sides at " + width);
      assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "feed overflow at " + width);
      assert.ok(await row("waiting").evaluate(el => el.scrollWidth <= el.clientWidth + 1), "long text at " + width);
    }
    const surface = () => row("waiting").evaluate(el => getComputedStyle(el).backgroundColor);
    const light = await surface();
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    assert.notEqual(await surface(), light);
    events = [...events, staff("quiet", "host", "减少动态效果")];
    await poll();
    await row("quiet").waitFor();
    assert.deepEqual(await entrances(), expected);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await row("v1").getByRole("button").click();
    events = events.map(e => e.event_id === "v1" ? staff("v1", "host", e.payload.content) : e);
    await poll();
    assert.equal(await row("v1").locator("strong").innerText(), "主播");
    assert.equal(await list.locator('[aria-pressed="true"]').count(), 0);
    await page.getByText("请从弹幕列表选择一条咨询。").waitFor();
    assert.deepEqual(await entrances(), expected);

    session = "fixture-two";
    events = [staff("only", "host", "本场仅有主播发言")];
    await poll();
    await row("only").waitFor();
    assert.deepEqual(await entrances(), expected);
    assert.deepEqual(await ids(), ["only"]);
    assert.deepEqual(await metrics(), ["—", "0", "0"]);
    await page.getByText("已收到工作人员公屏发言", { exact: false }).waitFor();
    await page.getByText("收到本场第一条咨询后，这里会显示回复建议。").waitFor();
    await page.locator('.reply-perch[data-alert="false"]').waitFor();
    assert.equal(await list.getByRole("button").count(), 0);
    await chooseFilter("待回答 0");
    await list.getByText("暂无待回答的消息").waitFor();
    session = "fixture-empty";
    events = [];
    await poll();
    await list.getByText(/等待新弹幕/).waitFor();
    events = [staff("first-public", "assistant", "空场的首条回流")];
    await poll();
    await row("first-public").waitFor();
    assert.deepEqual(await entrances(), [...expected, ["first-public", "translateX(14px)"]]);
    await page.getByRole("navigation", { name: "主导航" })
      .getByRole("button", { name: "知识库", exact: true }).click();
    await page.getByRole("searchbox", { name: "搜索当前知识库" }).fill("测试车位");
    await page.getByText("找到 1 条").waitFor();
    await page.getByText("合成停车资料", { exact: true }).waitFor();
    assert.equal(await page.getByText("合成预约资料", { exact: true }).count(), 0);
    assert.deepEqual(faults, []);
  } finally {
    await browser.close();
  }
});
