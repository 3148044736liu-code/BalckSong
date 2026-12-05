import { acceptRoomSnapshot, captureWindowAction } from "./room-snapshot.mjs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { submit, senderStatus } from "./sender.mjs";
import { estimateClock, captureTiming } from "./clock-sync.mjs";
import { createInterface } from "node:readline";
import WebSocket from "ws";
import { chromium } from "playwright-core";
import { LiveSession } from "./dist/collector/liveSession.js";
import { EventDeduplicator } from "./dist/pipeline/dedupe.js";
import { normalize } from "./dist/pipeline/normalizer.js";
import { displayUser, publicChatText, userAvatar } from "./display-user.mjs";
import { observeParticipants } from "./participant-identities.mjs";

const input = createInterface({ input: process.stdin });
let browser,
  roomPage,
  participants,
  sending = false;
const boot = randomUUID();
const profile = join(
  process.env.LOCALAPPDATA || process.cwd(),
  "TideCopilot",
  "reply-profile",
);
const handled = new Map();
async function showRoom() {
  if (!syncedChannel || syncedChannel !== channel) return output("access-offline");
  if (opening) return;
  if (roomPage && !roomPage.isClosed()) {
    if (
      roomPage.url().split(/[?#]/)[0].replace(/\/$/, "") ===
      "https://live.douyin.com/" + roomId
    ) {
      await roomPage.bringToFront().catch(() => output("sender-error"));
      return;
    }
  }
  if (run) change(run, true);
  else output("waiting-room");
}
async function capability(ws) {
  if (sending) return;
  const activeRun = run, activeRoom = roomId, activeSync = sync;
  const activePage = roomPage, activeAuthors = participants, revision = pageRevision;
  const reason = activeRun ? await senderStatus(activePage, activeRoom) : "waiting_room";
  if (channel === ws && ws.readyState === WebSocket.OPEN && !quitting &&
      run === activeRun && roomId === activeRoom && sync === activeSync &&
      pageRevision === revision && roomPage === activePage) {
    activeAuthors?.senderStatus(reason);
    ws.send(
      JSON.stringify({
        boot,
        run: activeRun, roomId: activeRoom, sync: activeSync,
        sender: reason === "ready",
        senderReason: reason,
        clientVersion: "1.4.3",
      }),
    );
  }
}
async function command(ws, frame) {
  const job = frame.command;
  const activePage = roomPage, activeRoom = roomId, activeSync = sync, revision = pageRevision;
  if (
    syncedChannel !== ws || channel !== ws ||
    run !== frame.run ||
    (frame.roomId !== undefined && frame.roomId !== activeRoom) ||
    (frame.sync !== undefined && frame.sync !== activeSync) ||
    !run ||
    !/^[a-f0-9-]{36}$/.test(job?.id)
  )
    return;
  const current = () => channel === ws && ws.readyState === WebSocket.OPEN && !quitting &&
    run === frame.run && roomId === activeRoom && sync === activeSync && roomPage === activePage && pageRevision === revision;
  const ack = (result) => {
    if (current())
      ws.send(
        JSON.stringify({ run: frame.run, roomId: activeRoom, sync: activeSync, ack: { id: job.id, ...result } }),
      );
  };
  if (handled.has(job.id)) return ack(handled.get(job.id));
  if (sending) return ack({ state: "failed", reason: "sender_busy" });
  sending = true;
  handled.set(job.id, { state: "unknown", reason: "receipt_missing" });
  try {
    const result = await submit(activePage, activeRoom, job.text, current);
    handled.set(job.id, result);
    if (handled.size > 256) handled.delete(handled.keys().next().value);
    ack(result);
  } finally {
    sending = false;
  }
}
const seen = new EventDeduplicator(10000);
const output = (line) => process.stdout.write(line + "\n");
let channel, syncedChannel, token, roomId, run, session, timer, retryTimer, sync;
let opening = false;
let clockCalibration, clockTimer;
let lastStatus, lastRun, lastRoom;
let pageRevision = 0;
let attempts = 0;
let count = 0;
let quitting = false;
let jobs = Promise.resolve();

function send(frame) {
  if (!run || channel !== syncedChannel || channel?.readyState !== WebSocket.OPEN) return;
  if (channel.bufferedAmount > 1048576) {
    channel.terminate();
    return;
  }
  channel.send(JSON.stringify({ run, roomId, sync, ...frame }));
}
function status(value) {
  if (lastStatus === value) return;
  lastStatus = value;
  output(value === "stopped" ? "window-paused" : value);
  send({ status: value });
}
async function closeWindow() {
  clearInterval(timer);
  if (session) await session.stop().catch(() => {});
  session = undefined;
  await browser?.close().catch(() => {});
  browser = undefined;
  roomPage = undefined;
  participants = undefined;
}
function change(next, openWindow) {
  clearInterval(timer);
  opening = Boolean(next && openWindow);
  run = next;
  // Invalidate the old page immediately, including retries with the same run ID.
  const revision = ++pageRevision;
  roomPage = undefined;
  participants = undefined;
  const targetRoom = roomId;
  const current = () => !quitting && run === next && pageRevision === revision && roomId === targetRoom;
  jobs = jobs
    .then(async () => {
      await closeWindow();
      if (!current()) return;
      lastStatus = undefined;
      if (!next) {
        output("ready");
        return;
      }
      if (lastRun !== next || lastRoom !== targetRoom) {
        count = 0;
        seen.reset();
        lastRun = next;
        lastRoom = targetRoom;
      }
      output("count " + count);
      if (!openWindow || !channel || channel !== syncedChannel) {
        status("stopped");
        return;
      }
      status("connecting");
      browser = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.TIDE_BROWSER,
        headless: false,
        chromiumSandbox: true,
        args: ["--mute-audio"],
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      if (!current()) return;
      const page = browser.pages()[0] || (await browser.newPage());
      if (!current()) return;
      roomPage = page;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      if (!current()) return;
      const url = "https://live.douyin.com/" + targetRoom;
      const authors = observeParticipants(page, targetRoom);
      participants = authors;
      session = new LiveSession(targetRoom, page, cdp, {
        onMessage(message, meta) {
          if (!current() || roomPage !== page || !channel || channel !== syncedChannel) return;
          if (page.url().split(/[?#]/)[0].replace(/\/$/, "") !== url) return;
          const e = normalize(message, meta, userAvatar);
          if (
            !e ||
            !["chat", "room"].includes(e.type) ||
            seen.isDuplicate(e.id)
          )
            return;
          const data =
            e.type === "chat"
              ? { content: publicChatText(e) }
              : { total: e.data.total };
          send({
            event: {
              type: e.type,
              roomId: targetRoom,
              id: e.id,
              ts: e.ts,
              timing: captureTiming(
                e,
                clockCalibration,
                performance.now(),
                Date.now(),
              ),
              user: displayUser(e, next, authors.idsFor(e)),
              data,
            },
          });
          if (e.type === "chat") output("count " + ++count);
        },
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      if (!current()) return;
      timer = setInterval(() => { if (current() && roomPage === page) status(session.status); }, 750);
      await session.waitForLive(3000);
    })
    .catch(async () => {
      await closeWindow();
      if (current()) status("error");
    }).finally(() => { if (current()) opening = false; });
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
  let heartbeat, capabilities;
  const renew = () => {
    clearTimeout(heartbeat);
    heartbeat = setTimeout(() => ws.terminate(), 45000);
  };
  ws.on("open", () => {
    renew();
    // Wait for the authoritative snapshot, even when resuming from disk.
    void capability(ws);
    capabilities = setInterval(() => void capability(ws), 2000);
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
    if (ws!==channel || quitting) return;
    let frame;
    try { frame = JSON.parse(raw.toString()); } catch { return; }
    if (!frame || typeof frame!=="object") return;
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
      output("credential " + roomId + " " + token);
      output("room " + roomId);
      return;
    }
    if (
      ["open", "copy"].includes(frame.access) &&
      /^[a-f0-9]{48}$/.test(frame.ticket)
    ) {
      output("access " + frame.access + " " + frame.ticket);
      return;
    }
    if (frame.command) {
      void command(ws, frame);
      return;
    }
    if (token && (frame.run === null || /^[0-9a-f-]{36}$/.test(frame.run))) {
      if (frame.awaitingVersion === true) return;
      attempts = 0;
      const updated = acceptRoomSnapshot(frame,roomId,sync);
      if (!updated) return;
      const first = ws !== syncedChannel;
      const action = captureWindowAction(run, roomId, frame.run, updated.roomId, first);
      const moved = roomId !== updated.roomId;
      syncedChannel = ws;
      if (first) output("workbench-online");
      sync=updated.sync;
      roomId=updated.roomId;
      if (moved) output("credential " + roomId + " " + token);
      output("room " + roomId);
      if (action === "keep") {
        if (first && lastStatus) { output(lastStatus === "stopped" ? "window-paused" : lastStatus); send({status:lastStatus}); }
      } else change(frame.run, action === "open");
      void capability(ws);
    }
  });
  ws.on("error", (err) => {
    if (err.message.includes("403")) void finish("denied");
  });
  ws.once("close", (code) => {
    if (channel !== ws) return;
    clearTimeout(heartbeat);
    clearInterval(clockTimer);
    clearInterval(capabilities);
    clockCalibration = undefined;
    if (quitting) return;
    if (code === 4001) return void finish("replaced");
    attempts = Math.min(8, attempts + 1);
    if (!token) return void finish("offline");
    syncedChannel = undefined;
    channel = undefined;
    output("reconnecting");
    retryTimer = setTimeout(
      () => attach(),
      Math.min(30000, 1000 * 2 ** attempts),
    );
  });
}
input.on("line", (line) => {
  if (line === "stop") void finish("stopped");
  else if (line === "retry" && run && channel && channel === syncedChannel && !opening) {
    if (lastStatus === "live" && roomPage && !roomPage.isClosed()) void showRoom();
    else change(run, true);
  }
  else if (line === "sender") void showRoom();
  else if (line === "access open" || line === "access copy") {
    if (token && channel?.readyState === WebSocket.OPEN)
      channel.send(JSON.stringify({ access: line.slice(7) }));
    else output("access-offline");
  } else if (!channel && /^resume \d{1,24} [a-f0-9]{64}$/.test(line)) {
    [, roomId, token] = line.split(" ");
    attach();
  } else if (!channel && !token && /^[a-f0-9]{24}$/.test(line)) attach(line);
});
input.on("close", () => void finish("stopped"));
