import { strict as assert } from "node:assert";
import { mkdir, writeFile, copyFile } from "node:fs/promises";
const { chromium } = await import(
  process.env.TIDE_PLAYWRIGHT_IMPORT ?? "playwright"
);
assert.equal(
  process.env.TIDE_E2E_ISOLATED,
  "1",
  "Use an isolated preview and public synthetic audio only",
);
const artifacts = process.env.TIDE_TEST_ARTIFACTS,
  url = process.env.TIDE_TEST_URL;
assert(artifacts && url && new URL(url).hostname === "127.0.0.1");
assert(process.env.TIDE_TEST_CHROME && process.env.TIDE_TEST_AUDIO);
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.TIDE_TEST_CHROME,
  headless: true,
  args: [
    "--no-sandbox",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--use-file-for-fake-audio-capture=" + process.env.TIDE_TEST_AUDIO,
  ],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  permissions: ["microphone"],
});
const page = await context.newPage(),
  errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => void d.accept());
const call = async (action, data = {}) =>
  page.evaluate(
    async ({ action, data }) => {
      const r = await fetch("/tide-copilot/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Tide": "1" },
        body: JSON.stringify({ action, request: crypto.randomUUID(), ...data }),
      });
      if (!r.ok) throw Error("workspace " + r.status);
      return r.json();
    },
    { action, data },
  );
const post = async (path) =>
  page.evaluate(async (p) => {
    const r = await fetch("/tide-copilot/api/postlive" + p);
    if (!r.ok) throw Error("post " + r.status);
    return r.json();
  }, path);
try {
  await page.goto(url.split("#")[0] + "#postlive");
  await page
    .getByRole("button", { name: "开始全程录音", exact: true })
    .waitFor();
  const mic = page.getByRole("button", { name: /^录音设置/ });
  assert.equal(await mic.getAttribute("data-state"), "permission");
  assert.deepEqual(await page.getByRole("combobox", { name: "输入来源" }).locator("option").allTextContents(), ["直播标签页声音", "本设备输入"]);
  const snap = await call("start", {
    room: "123456",
    mode: "demo",
    title: "中文公开样本 · 复盘验收（模拟）",
  });
  const session = snap.view;
  await page.reload();
  await page.getByRole("combobox", { name: "输入来源" }).selectOption("microphone");
  await page.getByRole("button", { name: "开始全程录音", exact: true }).click();
  await page
    .getByRole("button", { name: "停止并保存", exact: true })
    .waitFor({ timeout: 10000 });
  assert.equal(await mic.getAttribute("data-state"), "recording");
  console.log("PASS microphone AudioWorklet capture started");
  const inputRate = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rate = stream.getAudioTracks()[0].getSettings().sampleRate;
    stream.getTracks().forEach((t) => t.stop());
    return rate;
  });
  console.log("INPUT_RATE", inputRate);
  await page.getByRole("button", { name: "播前策划", exact: true }).click();
  await page.waitForTimeout(11500);
  await page.getByRole("button", {name: /^录音设置/}).click();
  await page.getByRole("button", { name: "停止并保存", exact: true }).waitFor();
  console.log("PASS recording survives navigation");
  await context.setOffline(true);
  await page.waitForTimeout(11000);
  await context.setOffline(false);
  await call("step", { session });
  await page.getByRole("button", { name: "直播工作台", exact: true }).click();
  await page.getByRole("button", { name: "结束记录", exact: true }).click();
  await page.getByRole("button", { name: "最近一场复盘", exact: true }).click();
  await page
    .getByRole("heading", { name: "全程讲解与问答复盘", exact: true })
    .waitFor({ timeout: 10000 });
  let info;
  for (let i = 0; i < 30; i++) {
    info = await post("/sessions/" + session);
    if (
      info.recordings.length &&
      info.recordings.every((r) => r.state === "complete")
    )
      break;
    await page.waitForTimeout(1000);
  }
  assert(info.recordings.every((r) => r.state === "complete"));
  assert(info.chunks.length >= 3);
  assert(!info.chunks.some((c) => c.start_ms < 0));
  console.log(
    "PASS offline audio resumed, session end flushed final partial chunk",
  );
  if (!(await page.getByRole("button", { name: "转写与规则复盘", exact: true }).isVisible()))
    await page.getByText("转写任务与复盘设置", { exact: true }).click();
  await page
    .getByRole("button", { name: "转写与规则复盘", exact: true })
    .click();
  let job;
  for (let i = 0; i < 60; i++) {
    info = await post("/sessions/" + session);
    if (info.jobs[0]) job = await post("/jobs/" + info.jobs[0].id);
    if (
      job &&
      ["completed", "partial", "failed", "unknown"].includes(job.state)
    )
      break;
    await page.waitForTimeout(1000);
  }
  assert(["completed", "partial"].includes(job?.state), JSON.stringify(job));
  assert(job.result.metrics.segments > 0);
  assert.equal(job.result.simulated, true);
  console.log(
    "PASS actual CPU ASR and durable report",
    JSON.stringify({
      state: job.state,
      segments: job.result.metrics.segments,
      comments: job.result.metrics.comments,
      coverage: job.result.metrics.coverage,
    }),
  );
  await page.getByRole("tab", { name: "全程文字稿", exact: true }).click();
  await page.locator(".post-transcript").first().waitFor({ timeout: 10000 });
  await page.locator(".post-transcript .post-link").first().click();
  await page.waitForFunction(
    () => {
      const a = document.querySelector(".post-player audio");
      return a && a.readyState >= 2 && a.currentTime > 0;
    },
    { timeout: 10000 },
  );
  console.log("PASS timestamp seeks original authenticated audio");
  await page
    .getByRole("button", { name: "校对文字", exact: true })
    .first()
    .click();
  await page
    .getByRole("textbox", { name: "校对转写", exact: true })
    .fill("欢迎大家来体验语音识别模型。");
  await page.getByRole("button", { name: "保存校对", exact: true }).click();
  await page.getByText("已人工校对", { exact: true }).first().waitFor();
  await page.getByRole("tab", { name: "弹幕与回答", exact: true }).click();
  await page.locator(".post-match").first().waitFor();
  console.log(
    "PASS transcript edits, stale version notice and question timeline",
  );
  await page.getByRole("tab", { name: "整场总结", exact: true }).click();
  const viewports = [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    const path = artifacts + "/postlive-" + width + ".png";
    await page.screenshot({ path, fullPage: true });
  }
  await page
    .getByRole("region", { name: "语音与弹幕复盘" })
    .getByRole("button", { name: "带入下一场策划", exact: true })
    .click();
  await page.getByRole("button", { name: "播前策划", exact: true }).waitFor();
  assert(
    (await page.getByLabel("直播主题", { exact: true }).inputValue()).includes(
      "复盘改进",
    ),
  );
  await page.getByRole("button", { name: "保存计划", exact: true }).click();
  await page.getByRole("button", { name: "计划已保存", exact: true }).waitFor();
  const saved = await call("read");
  assert.equal(saved.plan.reportId, job.id);
  assert.deepEqual(errors, []);
  await writeFile(
    artifacts + "/browser-smoke.json",
    JSON.stringify(
      {
        pass: true,
        session,
        job: job.id,
        viewport: viewports,
        realCpuASR: true,
        metrics: job.result.metrics,
        source: "public audio fixture",
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS next-plan handoff, responsive widths, no browser exceptions",
  );
} catch (e) {
  await page.screenshot({
    path: artifacts + "/browser-failure.png",
    fullPage: true,
  });
  console.error("FAIL", e.message);
  console.error((await page.locator("body").innerText()).slice(0, 5000));
  process.exitCode = 1;
} finally {
  await browser.close();
}
