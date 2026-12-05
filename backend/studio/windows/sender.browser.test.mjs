// Run with TIDE_TEST_PLAYWRIGHT pointing at an isolated Playwright installation.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { submit, ready } from "./sender.mjs";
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
    '<div data-e2e="live-chatting"><div data-slate-editor="true" contenteditable="true"></div></div>';
  await context.route("**/*", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: html }),
  );
  const page = await context.newPage(),
    room = "123456";
  await page.goto("https://live.douyin.com/" + room);
  assert.equal(await ready(page, room), false);
  await context.addCookies([
    { name: "sessionid", value: "fixture", url: "https://live.douyin.com/" },
  ]);
  assert.equal(await ready(page, room), true);
  await page.evaluate(() => {
    window.replies = [];
    const e = document.querySelector("[contenteditable]");
    e.onkeydown = (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        window.replies.push(e.innerText);
        e.textContent = "";
      }
    };
  });
  const send = (text) => submit(page, room, text, () => true);
  assert.equal(await send("营业时间：09:00-18:00"), "submitted");
  await page.locator("[contenteditable]").fill("正在手动编辑");
  assert.equal(await send("测试"), "failed");
  await page.locator("[contenteditable]").fill("");
  await page.evaluate(
    () =>
      (document.querySelector("[contenteditable]").onkeydown = (e) =>
        e.preventDefault()),
  );
  assert.equal(await send("待核实样例"), "unknown");
  assert.deepEqual(await page.evaluate(() => window.replies), [
    "营业时间：09:00-18:00",
  ]);
  await page.goto("https://live.douyin.com/654321");
  assert.equal(await send("错房间"), "failed");
  console.log(
    "PASS mocked Chromium editor, login state, submitted, existing draft, ambiguous receipt and wrong room",
  );
} finally {
  await browser.close();
}
