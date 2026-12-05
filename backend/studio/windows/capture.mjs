import { estimateClock, captureTiming } from "./clock-sync.mjs";
import { createInterface } from "node:readline";
import WebSocket from "ws";
import { chromium } from "playwright-core";
import { LiveSession } from "./dist/collector/liveSession.js";
import { EventDeduplicator } from "./dist/pipeline/dedupe.js";
import { normalize } from "./dist/pipeline/normalizer.js";
import { displayUser } from "./display-user.mjs";

const input = createInterface({ input: process.stdin });
let browser;
const seen = new EventDeduplicator(10000);
const output = (line) => process.stdout.write(line + "\n");
let channel, token, roomId, run, session, timer, retryTimer;
let clockCalibration, clockTimer;
let lastStatus, lastRun;
let attempts = 0;
let count = 0;
let quitting = false;
let jobs = Promise.resolve();

function send(frame) {
  if (!run || channel?.readyState !== WebSocket.OPEN) return;
  if (channel.bufferedAmount > 1048576) {
    channel.terminate();
    return;
  }
  channel.send(JSON.stringify({ run, ...frame }));
}
function status(value) {
  if (lastStatus === value) return;
  lastStatus = value;
  output(value);
  send({ status: value });
}
async function closeWindow() {
  clearInterval(timer);
  if (session) await session.stop().catch(() => {});
  session = undefined;
  await browser?.close().catch(() => {});
  browser = undefined;
}
function change(next, force = false) {
  if (!force && run === next) return;
  clearInterval(timer);
  run = next;
  const target = channel;
  jobs = jobs
    .then(async () => {
      await closeWindow();
      if (quitting || target !== channel || run !== next) return;
      lastStatus = undefined;
      if (!next) {
        output("ready");
        return;
      }
      if (lastRun !== next) {
        count = 0;
        seen.reset();
        lastRun = next;
      }
      output("count " + count);
      status("connecting");
      browser = await chromium.launch({
        executablePath: process.env.TIDE_BROWSER,
        headless: false,
        chromiumSandbox: true,
        args: ["--mute-audio"],
      });
      const page = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      const url = "https://live.douyin.com/" + roomId;
      session = new LiveSession(roomId, page, cdp, {
        onMessage(message, meta) {
          if (run !== next || target !== channel || quitting) return;
          if (page.url().split(/[?#]/)[0].replace(/\/$/, "") !== url) return;
          const e = normalize(message, meta);
          if (
            !e ||
            !["chat", "room"].includes(e.type) ||
            seen.isDuplicate(e.id)
          )
            return;
          const data =
            e.type === "chat"
              ? { content: e.data.content }
              : { total: e.data.total };
          send({
            event: {
              type: e.type,
              roomId,
              id: e.id,
              ts: e.ts,
              timing: captureTiming(
                e,
                clockCalibration,
                performance.now(),
                Date.now(),
              ),
              user: displayUser(e, next),
              data,
            },
          });
          if (e.type === "chat") output("count " + ++count);
        },
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      if (run !== next || target !== channel || quitting) return;
      timer = setInterval(() => status(session.status), 750);
      await session.waitForLive(3000);
    })
    .catch(async () => {
      await closeWindow();
      if (run === next && channel === target && !quitting) status("error");
    });
}
async function finish(reason) {
  if (quitting) return;
  quitting = true;
  output(reason);
  clearTimeout(retryTimer);
  channel?.terminate();
  setTimeout(() => process.exit(1), 5500).unref();
  await jobs;
  await closeWindow();
  process.exit(0);
}
function attach(code) {
  const ws = new WebSocket("wss://himice.net/tide-copilot/api/studio", {
    headers: { authorization: token ? "Bearer " + token : "Pair " + code },
    handshakeTimeout: 10000,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  channel = ws;
  let heartbeat;
  const renew = () => {
    clearTimeout(heartbeat);
    heartbeat = setTimeout(() => ws.terminate(), 45000);
  };
  ws.on("open", () => {
    renew();
    clockCalibration = undefined;
    const probe = () => {
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ clock: "ping", client: performance.now() }));
    };
    probe();
    clockTimer = setInterval(probe, 30000);
  });
  ws.on("ping", renew);
  ws.on("message", (raw) => {
    const frame = JSON.parse(raw.toString());
    if (
      frame.clock === "pong" &&
      Number.isFinite(frame.client) &&
      Number.isSafeInteger(frame.received) &&
      Number.isSafeInteger(frame.sent)
    ) {
      const sample = estimateClock(
        frame.client,
        frame.received,
        frame.sent,
        performance.now(),
      );
      if (sample) clockCalibration = sample;
      return;
    }
    if (
      !token &&
      /^[0-9a-f]{64}$/.test(frame.token) &&
      /^\d{1,24}$/.test(frame.roomId)
    ) {
      token = frame.token;
      roomId = frame.roomId;
      output("room " + roomId);
      return;
    }
    if (token && (frame.run === null || /^[0-9a-f-]{36}$/.test(frame.run))) {
      attempts = 0;
      change(frame.run);
    }
  });
  ws.on("error", (err) => {
    if (err.message.includes("403")) void finish("denied");
  });
  ws.once("close", (code) => {
    clearTimeout(heartbeat);
    clearInterval(clockTimer);
    clockCalibration = undefined;
    if (quitting) return;
    if (code === 4001) return void finish("replaced");
    if (!token || ++attempts > 8) return void finish("offline");
    clearInterval(timer);
    run = undefined;
    channel = undefined;
    jobs = jobs.then(closeWindow);
    output("reconnecting");
    retryTimer = setTimeout(
      () => attach(),
      Math.min(30000, 1000 * 2 ** attempts),
    );
  });
}
input.on("line", (line) => {
  if (line === "stop") void finish("stopped");
  else if (line === "retry" && run) change(run, true);
  else if (!channel && !token && /^[a-f0-9]{24}$/.test(line)) attach(line);
});
input.on("close", () => void finish("stopped"));
