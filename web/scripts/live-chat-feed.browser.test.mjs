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
const goodPhoto = "https://p3-sign.douyinpic.com/avatar/viewer.png?sig=a%2Bb&x=2&x=1";
const hostPhoto = "https://p9.byteimg.com/avatar/host.png";
const badPhoto = "https://p6.byteacctimg.com/avatar/broken.png";
const forbiddenPhoto = "https://p3-sign.douyinpic.com.example.org/private.png";
const pixel = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
const clockAt = seconds => new Date(Date.parse(stamp) + seconds * 1000).toISOString();
const posted = (event, seconds, seq) => ({ ...event, occurred: clockAt(seconds), seq });

function viewer(id, nickname, content, props = {}) {
  return { event_id: id, kind: "chat", source: "dyhub", occurred: stamp, received: stamp,
    answered: false, payload: { nickname, content, reply: "建议 " + id, intent: "交通", ...props } };
}
function staff(id, role, content) {
  return { event_id: id, kind: "staff_chat", source: "dyhub", occurred: stamp, received: stamp,
    payload: { participantRole: role, nickname: "同名", content } };
}

test("public chat through the live workspace and repeated read snapshots", async t => {
  await stat(resolve(out, "index.html"));
  const browser = await chromium.launch({ executablePath: process.env.TIDE_TEST_CHROMIUM });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const faults = [];
    page.on("pageerror", error => faults.push(error.message));
    const first = posted({ ...viewer("v0", "主播", "同一句", { scene: "天气环境", avatarUrl: goodPhoto }),
      delivery: "submitted", delivery_mode: "manual" }, 10, "208");
    const negative = posted(viewer("v1", "AI 助手", "需要售后", {
      intent: "售后", intents: ["售后", "退款"], scene: "负面反馈", priority: "P1", avatarUrl: badPhoto,
    }), 25, "9007199254740992");
    const done = posted({ ...viewer("done", "观众", "已处理的咨询", {
      intent: "价格", scene: "意向客户", priority: "P2", avatarUrl: forbiddenPhoto,
    }), answered: true }, 3, 512);
    const assistant = posted(staff("a", "assistant", "同一句"), 25, "9007199254740993");
    const host = posted(staff("h", "host", "同一句"), 25, "9007199254740993");
    host.payload.avatarUrl = hostPhoto;
    const photoRequests = [];
    let events = [first, host, negative, assistant, done, { ...staff("speech", "host", "未回流的口播"), kind: "speech" }];
    let session = "fixture-one";
    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) {
        photoRequests.push(req.url());
        if ([goodPhoto, hostPhoto].includes(req.url())) return route.fulfill({contentType: "image/gif", body: pixel});
        if (req.url() === badPhoto) return route.fulfill({ status: 404 });
        return route.abort();
      }
      if (!url.pathname.startsWith(prefix)) return route.abort();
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
    const category = page.getByRole("combobox", { name: "问题分类" });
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
    assert.deepEqual(await ids(), ["done", "v0", "v1", "a", "h"]);
    assert.deepEqual(await entrances(), []);
    assert.equal(await list.getByRole("button").count(), 3);
    assert.equal(await row("a").locator("strong").innerText(), "AI 助手");
    assert.equal(await row("h").locator("strong").innerText(), "主播");
    assert.equal(await list.getByText("同一句", { exact: true }).count(), 3);
    assert.doesNotMatch(await list.innerText(), /建议 v0|未回流的口播/);
    assert.deepEqual(await metrics(), ["—", "1", "2"]);
    await page.getByText("采集 3 条观众弹幕").waitFor();
    await page.locator('.reply-perch[data-alert="true"]').waitFor();
    await t.test("real avatars, invalid hosts, failed downloads and assistant fallback", async () => {
      for (const [id, src] of [["v0", goodPhoto], ["h", hostPhoto]]) {
        const img = row(id).locator("img");
        assert.equal(await img.getAttribute("src"), src);
        await img.evaluate(image => image.decode());
        assert.equal(await img.evaluate(image => image.naturalWidth), 1);
      }
      await row("v1").getByText("A", { exact: true }).waitFor();
      assert.equal(await row("v1").locator("img").count(), 0);
      assert.equal(await row("done").locator("img").count(), 0);
      await row("done").getByText("观", { exact: true }).waitFor();
      const fish = row("a").locator("img");
      assert.match(await fish.getAttribute("src"), /yuduoduo\.[^/]*webp/);
      await fish.evaluate(image => image.decode());
      assert.equal(photoRequests.includes(forbiddenPhoto), false);
      assert.ok(photoRequests.includes(badPhoto));
      await poll();
      assert.equal(photoRequests.filter(url => url === badPhoto).length, 1);
    });

    await t.test("actual scenes and intents intersect queue state and keep question labels", async () => {
      assert.equal(await row("done").locator("em").innerText(), "P2 意向客户");
      assert.equal(await row("v1").locator("em").innerText(), "P1 负面反馈");
      await category.selectOption("意向客户");
      await chooseFilter("已回答");
      assert.deepEqual(await ids(), ["done"]);
      await category.selectOption("负面反馈");
      assert.deepEqual(await ids(), []);
      await chooseFilter("优先 1");
      assert.deepEqual(await ids(), ["v1"]);
      await chooseFilter("全部");
      await category.selectOption("退款");
      assert.deepEqual(await ids(), ["v1"]);
      await category.selectOption("天气环境");
      await chooseFilter("待回答 1");
      assert.deepEqual(await ids(), ["v0"]);
      await category.selectOption("");
      await chooseFilter("全部");
    });
    await row("v1").getByRole("button").focus();
    await page.keyboard.press("Enter");
    assert.equal(await reply.innerText(), "建议 v1");
    await row("h").click();
    assert.equal(await reply.innerText(), "建议 v1");

    const repeated = posted(viewer("v2", "同名", "同一句", { intent: "互动" }), 5, 601);
    const late = posted(staff("a2", "assistant", first.payload.reply), 40, 600);
    events = [...events, repeated, late];
    await poll();
    await row("a2").waitFor();
    assert.deepEqual(await ids(), ["done", "v2", "v0", "v1", "a", "h", "a2"]);
    const expected = [["v2", "translateX(-14px)"], ["a2", "translateX(14px)"]];
    assert.deepEqual(await entrances(), expected);
    // Slide the snapshot window, move the selected viewer's index and correct a nickname.
    const corrected = { ...late, payload: { ...late.payload, nickname: "已校正昵称", avatarUrl: goodPhoto } };
    const restored = { ...negative, payload: { ...negative.payload, avatarUrl: hostPhoto } };
    events = [host, done, assistant, repeated, restored, corrected, { ...corrected }];
    await poll();
    await row("a2").getByText("已校正昵称").waitFor();
    assert.deepEqual(await ids(), ["done", "v2", "v1", "a", "h", "a2"]);
    assert.equal(await row("a2").locator("img").getAttribute("src"), goodPhoto);
    const restoredAvatar = row("v1").locator("img");
    await restoredAvatar.evaluate(image => image.decode());
    assert.equal(await restoredAvatar.getAttribute("src"), hostPhoto);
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
    assert.equal(await row("only").locator("strong").innerText(), "主播");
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
    await t.test("legacy clocks, missing sequence and a corrected occurrence on reconnect", async () => {
      session = "fixture-clock";
      const missing = { ...viewer("no-clock", "甲", "缺时间"), occurred: "", received: "" };
      const received = { ...viewer("receive", "乙", "仅有接收时间"), occurred: "", received: clockAt(4) };
      const picked = posted(viewer("picked", "己", "选中的问题"), 7, 2);
      const z = posted(viewer("z", "丙", "同刻"), 6);
      const a = posted(viewer("a", "丁", "同刻"), 6);
      const sequenced = posted(staff("seq", "host", "同刻有序号"), 6, "20");
      events = [picked, z, received, missing, sequenced, a];
      await poll();
      await row("no-clock").waitFor();
      assert.deepEqual(await ids(), ["no-clock", "receive", "seq", "a", "z", "picked"]);
      assert.equal(await row("no-clock").locator("time").innerText(), "—");
      assert.match(await row("receive").locator("time").innerText(), /^接收 /);
      await row("picked").getByRole("button").click();
      const before = await entrances();
      events = [a, sequenced, missing, received, z, posted(picked, 1, 2)];
      await poll();
      assert.deepEqual(await ids(), ["no-clock", "picked", "receive", "seq", "a", "z"]);
      assert.equal(await row("picked").getByRole("button").getAttribute("aria-pressed"), "true");
      assert.deepEqual(await entrances(), before);
    });

    await t.test("oral and manual answers, submission receipts and in-progress states", async () => {
      session = "fixture-receipts";
      const question = (id, delivery, answered = false) => ({ ...viewer(id, id, id, {
        scene: "一般咨询", priority: "P1",
      }), delivery, answered });
      events = [
        { ...question("sent-manual", "submitted"), delivery_mode: "manual" },
        { ...question("sent-auto", "submitted"), delivery_mode: "auto" },
        question("queued", "queued"), question("inflight", "inflight"), question("unknown", "unknown"),
        question("flagged", undefined, true), question("spoken", undefined, true), question("both", "submitted", true),
        { ...viewer("ordinary", "观众", "哈哈", { intent: "互动" }), answered: true },
        { ...viewer("greeting", "观众", "你好", { scene: "问候", intent: "问候" }), delivery: "submitted" },
        staff("operator", "assistant", "工作人员真实发言"),
      ];
      events.find(e => e.event_id === "spoken").payload.hostAnswer = {quote:"口头答复"};
      await poll();
      await row("sent-auto").waitFor();
      assert.deepEqual(await metrics(), ["—", "3", "5"]);
      const notes = {
        "sent-manual": "已提交到公屏，待确认回答", "sent-auto": "已提交到公屏，待确认回答",
        queued: "等待提交，未回答", inflight: "正在提交，未回答", unknown: "提交结果待核实，未回答",
        flagged: "已回答", spoken: "已回答", both: "已提交到公屏，已回答",
      };
      for (const [id, note] of Object.entries(notes)) {
        const dot = row(id).getByRole("img", {name: note, exact: true});
        assert.equal(await dot.getAttribute("title"), note);
        assert.equal(await row(id).locator("em").innerText(), "P1 一般咨询");
        assert.ok(await dot.evaluate(el => el.getBoundingClientRect().left >=
          el.parentElement.querySelector(".content").getBoundingClientRect().right));
      }
      for (const id of ["ordinary", "greeting", "operator"]) {
        assert.equal(await row(id).locator("[data-answered]").count(), 0);
      }
      const dotColor = (id, prop) => row(id).locator("[data-answered]")
        .evaluate((el, name) => getComputedStyle(el, "::before").getPropertyValue(name), prop);
      assert.notEqual(await dotColor("flagged", "background-color"), await dotColor("unknown", "background-color"));
      assert.equal(await dotColor("sent-auto", "border-top-color"), await dotColor("queued", "background-color"));
      await chooseFilter("待回答 5");
      assert.deepEqual(await ids(), ["inflight", "queued", "sent-auto", "sent-manual", "unknown"]);
      await chooseFilter("优先 5");
      assert.deepEqual((await ids()).sort(), ["inflight", "queued", "sent-auto", "sent-manual", "unknown"]);
      await chooseFilter("已回答");
      assert.deepEqual(await ids(), ["both", "flagged", "spoken"]);
      events.find(e => e.event_id === "sent-auto").answered = true;
      await poll();
      await row("sent-auto").getByRole("img", {name: "已提交到公屏，已回答"}).waitFor();
      assert.deepEqual(await metrics(), ["—", "4", "4"]);
      await chooseFilter("全部");
    });

    await t.test("following the bottom and reading history across a reconnect", async () => {
      session = "fixture-scroll";
      events = Array.from({ length: 40 }, (_, i) => posted(viewer("q-" + i, "观众", "问题 " + i), i, i + 1));
      await poll();
      await row("q-39").waitFor();
      const atBottom = () => list.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
      assert.ok(await atBottom());
      await list.evaluate(el => { el.scrollTop = 24; el.dispatchEvent(new Event("scroll")); });
      events = [posted(viewer("new", "观众", "最新一条"), 60, 44), ...events.slice().reverse()];
      await poll();
      assert.equal((await ids()).at(-1), "new");
      assert.equal(await atBottom(), false);
      await list.evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event("scroll")); });
      events = [posted(viewer("newer", "观众", "下一条"), 63, 45), ...events];
      await poll();
      assert.ok(await atBottom());
    });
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
