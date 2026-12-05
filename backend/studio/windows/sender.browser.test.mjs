// Exercise a Slate-style beforeinput model with actual Chromium keyboard events.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { submit, senderStatus } from "./sender.mjs";
const require = createRequire(process.env.TIDE_TEST_PLAYWRIGHT);
const { chromium } = require("playwright");
const binary = (await import(require.resolve("@sparticuz/chromium"))).default;
const browser = await chromium.launch({
  executablePath: await binary.executablePath(),
  args: binary.args,
});
try {
  const context = await browser.newContext();
  const html =
    '<meta charset="utf-8"><div data-e2e="live-chatting"><div data-slate-editor="true" contenteditable="true"><span data-slate-placeholder contenteditable="false">说点什么…</span><span data-slate-zero-width="n">&#8203;</span></div></div>';
  await context.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: html }),
  );
  const room = "123456",
    page = await context.newPage();
  await page.goto("https://live.douyin.com/" + room);
  const status = () => senderStatus(page, room);
  const send = (text) => submit(page, room, text, () => true);
  assert.equal(await status(), "login_required");
  await context.addCookies([
    { name: "sessionid", value: "test-fixture", url: page.url() },
  ]);
  await page.evaluate(() => {
    const editor = document.querySelector("[contenteditable=true]");
    const empty = editor.innerHTML;
    window.echoes = [];
    window.enterCount = 0;
    editor.addEventListener("beforeinput", (e) => {
      if (e.inputType !== "insertText") return;
      e.preventDefault();
      editor.textContent = window.limit ? e.data.slice(0, 3) : e.data;
    });
    editor.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      window.enterCount++;
      if (window.keep) return;
      window.echoes.push(editor.textContent);
      editor.innerHTML = empty;
    });
  });
  assert.equal(await status(), "ready");
  assert.deepEqual(await send("收到，门店在荣山寮。"), { state: "submitted" });
  assert.equal(await status(), "ready");
  await page.evaluate(
    () =>
      (document.querySelector("[contenteditable=true]").textContent =
        "主播手写草稿"),
  );
  assert.deepEqual(await send("测试"), {
    state: "failed",
    reason: "draft_present",
  });
  assert.equal(
    await page.locator("[contenteditable=true]").innerText(),
    "主播手写草稿",
  );
  await page.evaluate(() => {
    document.querySelector("[contenteditable=true]").textContent = "";
    window.limit = true;
  });
  assert.equal((await send("这是限长测试")).reason, "text_limited");
  await page.evaluate(() => {
    document.querySelector("[contenteditable=true]").textContent = "";
    window.limit = false;
    window.keep = true;
  });
  assert.deepEqual(await send("待核实"), {
    state: "unknown",
    reason: "receipt_missing",
  });
  assert.deepEqual(await page.evaluate(() => window.echoes), [
    "收到，门店在荣山寮。",
  ]);
  assert.equal(await page.evaluate(() => window.enterCount), 2);
  await page.goto("https://live.douyin.com/654321");
  assert.equal((await send("错房间")).reason, "wrong_room");
  await page.close();
  assert.equal(await status(), "window_closed");
  console.log(
    "PASS real Chromium, invisible Slate placeholder, beforeinput, pre-existing draft, length limit, missing receipt, wrong room, window closed",
  );
} finally {
  await browser.close();
}
