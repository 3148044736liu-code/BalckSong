// Run against an isolated build and a *_test database; only generated PCM and comments are used.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, mkdir, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";

assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/);
if (process.argv[2] === "fixture") {
  const root = await mkdtemp(tmpdir() + "/tide-minutes-test-");
  process.env.TIDE_POSTLIVE_DATA = root;
  const { db } = await import("../workspace.ts");
  const { createApp } = await import("../server.ts");
  const cookie = randomBytes(32).toString("hex");
  const owner = (
    await db.query("INSERT INTO spaces(digest) VALUES($1) RETURNING id", [
      createHash("sha256").update(cookie).digest("hex"),
    ])
  ).rows[0].id;
  const start = Date.parse("2026-06-01T08:00:00Z"),
    sid = randomUUID(),
    rid = randomUUID();
  await db.query(
    "INSERT INTO sessions(id,owner,room,title,mode,started,ended,request_id) VALUES ($1,$2,'123456','会议实录验收','dyhub',$3,$4,$5)",
    [sid, owner, new Date(start), new Date(start + 10000), randomUUID()],
  );
  for (const [at, kind, payload] of [
    [1000, "chat", { nickname: "观众甲", content: "请问几点开门？" }],
    [
      4500,
      "staff_chat",
      {
        nickname: "小店副播",
        content: "我来补充一下。",
        participantRole: "assistant",
      },
    ],
    [
      7000,
      "staff_chat",
      {
        nickname: "主播甲",
        content: "给大家打个招呼。",
        participantRole: "host",
      },
    ],
  ])
    await db.query(
      "INSERT INTO events(session_id,event_id,kind,source,occurred,received,payload) VALUES($1,$2,$3,'dyhub',$4,$4,$5)",
      [sid, randomUUID(), kind, new Date(start + at), payload],
    );
  await db.query(
    "INSERT INTO post_recordings(id,owner,session_id,state,last_seq,source,asr_revision) VALUES ($1,$2,$3,'complete',4,'microphone','test')",
    [rid, owner, sid],
  );
  await mkdir(resolve(root, rid));
  for (let seq = 0; seq < 5; seq++) {
    const pcm = Buffer.alloc(64000);
    for (let k = 0; k < 32000; k++)
      pcm.writeInt16LE(
        Math.round(
          1000 * Math.sin((2 * Math.PI * (300 + seq * 30) * k) / 16000),
        ),
        k * 2,
      );
    await writeFile(resolve(root, rid, seq + ".pcm"), pcm);
    await db.query(
      "INSERT INTO post_chunks(recording_id,seq,start_ms,samples,sha256,uncertainty_ms) VALUES($1,$2,$3,32000,$4,15)",
      [rid, seq, seq * 2000, createHash("sha256").update(pcm).digest("hex")],
    );
  }
  await db.query(
    "INSERT INTO post_segments(id,owner,session_id,recording_id,asr_revision,start_ms,end_ms,text_raw,text,quality) VALUES ($1,$2,$3,$4,'test',2500,4200,'稍等一下','稍等一下',$5)",
    [randomUUID(), owner, sid, rid, { speaker: "host_track" }],
  );
  const api = createApp(),
    staticRoot = fileURLToPath(new URL("../../web/out/", import.meta.url));
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path.startsWith("/tide-copilot/api/")) {
      req.url = req.url.slice("/tide-copilot/api".length);
      api.emit("request", req, res);
      return;
    }
    if (!path.startsWith("/tide-copilot/")) return res.writeHead(404).end();
    const p = resolve(
      staticRoot,
      "." +
        path.slice("/tide-copilot".length) +
        (path.endsWith("/") ? "index.html" : ""),
    );
    if (!p.startsWith(resolve(staticRoot) + sep))
      return res.writeHead(404).end();
    const mime = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript",
      ".css": "text/css",
      ".svg": "image/svg+xml",
      ".woff2": "font/woff2",
      ".png": "image/png",
      ".webp": "image/webp",
    };
    try {
      const data = await readFile(p);
      res
        .writeHead(200, {
          "Content-Type": mime[extname(p)] ?? "application/octet-stream",
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.TIDE_ORIGIN = "http://127.0.0.1:" + server.address().port;
  process.stdout.write(
    JSON.stringify({
      base: process.env.TIDE_ORIGIN + "/tide-copilot/",
      cookie,
    }) + "\n",
  );
  process.stdin.resume();
  process.stdin.once("end", () => process.exit(0));
} else {
  const require = createRequire(process.env.TIDE_TEST_PLAYWRIGHT);
  const { chromium } = require("playwright"),
    engine = (await import(require.resolve("@sparticuz/chromium"))).default;
  const child = spawn(
    "runuser",
    [
      "-u",
      "tide_copilot",
      "--",
      "env",
      "TIDE_DB=" + process.env.TIDE_DB,
      "node",
      process.env.TIDE_TEST_FIXTURE,
      "fixture",
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  let browser;
  try {
    const stdout = createInterface({ input: child.stdout });
    const exited = once(child, "exit").then(([code]) => {
      throw Error("test fixture exited " + code);
    });
    const [line] = await Promise.race([once(stdout, "line"), exited]);
    const { base, cookie } = JSON.parse(line);
    stdout.close();
    browser = await chromium.launch({
      executablePath: await engine.executablePath(),
      args: engine.args,
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "tide_space", value: cookie, url: base },
    ]);
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base);
    await page.getByRole("button", { name: "播后复盘", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "全程文字稿" }),
      lines = panel.getByRole("listitem");
    await panel.getByText("给大家打个招呼。", { exact: true }).waitFor();
    assert.deepEqual(await lines.locator("time").allTextContents(), [
      "16:00:01",
      "16:00:02",
      "16:00:04",
      "16:00:07",
    ]);
    assert.deepEqual(
      await lines.evaluateAll((nodes) =>
        nodes.map((x) => [x.dataset.role, x.dataset.side]),
      ),
      [
        ["viewer", "audience"],
        ["host", "staff"],
        ["assistant", "staff"],
        ["host", "staff"],
      ],
    );
    const audio = page.locator('audio[aria-label="全场录音播放器"]');
    await page.waitForFunction(
      () =>
        document.querySelector('audio[aria-label="全场录音播放器"]')
          ?.duration === 10,
    );
    await audio.evaluate((a) => {
      a.playbackRate = 4;
    });
    await page.getByRole("button", { name: "从头播放全场" }).click();
    await page.waitForFunction(
      () => document.querySelector('audio[aria-label="全场录音播放器"]').ended,
    );
    assert.equal(await audio.evaluate((a) => a.currentTime), 10);
    await panel
      .getByRole("button", { name: "从 16:00:02 回听", exact: true })
      .click();
    await page.waitForFunction(() => {
      const a = document.querySelector('audio[aria-label="全场录音播放器"]');
      return a.paused && a.currentTime >= 4.15 && a.currentTime < 4.7;
    });
    console.log(
      "PASS continuous 10 seconds across five two-second files and timestamped speech seek",
    );
    await panel
      .getByRole("textbox", { name: "搜索全场文字或昵称" })
      .fill("观众甲");
    await panel.getByRole("button", { name: "搜索", exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[aria-label="按时间排列的发言"] li')
          .length === 1,
    );
    await panel.getByRole("button", { name: "清除", exact: true }).click();
    await panel.getByRole("button", { name: "校对文字", exact: true }).click();
    await panel.getByRole("textbox", { name: "校对转写" }).fill("稍等我一下");
    await panel.getByRole("button", { name: "保存校对", exact: true }).click();
    await panel.getByText("稍等我一下", { exact: true }).waitFor();
    await panel.getByText("已人工校对", { exact: true }).waitFor();
    if (process.env.TIDE_TEST_SCREENSHOT)
      await panel.screenshot({ path: process.env.TIDE_TEST_SCREENSHOT });
    assert.deepEqual(errors, []);
    console.log(
      "PASS authenticated review at normal web entry, chronological Beijing times, both staff roles, search, ASR correction",
    );
  } finally {
    await browser?.close();
    child.stdin.end();
  }
}
