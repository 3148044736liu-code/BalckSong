import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Runs only against the isolated HTTP fixture. All sound comes from a local oscillator.
async function launchFixtureBrowser() {
  const { chromium } = await import(process.env.TIDE_PLAYWRIGHT_IMPORT ?? "playwright");
  return chromium.launch({ executablePath: process.env.TIDE_TEST_CHROME,
    headless: true, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
}

export async function checkBrowserAudio(origin, session, recording, partialSession) {
  const browser = await launchFixtureBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(origin + "/audio-fixture");
    const result = await page.evaluate(async ({ session, recording }) => {
      const base = "/tide-copilot/api/postlive";
      const get = async (path, init) => {
        const response = await fetch(base + path, init);
        if (!response.ok) throw Error("synthetic audio HTTP " + response.status);
        return response;
      };
      const clock = new AudioContext({ sampleRate: 16000 });
      await clock.audioWorklet.addModule("/audio-worklet.js");
      const oscillator = clock.createOscillator();
      const media = clock.createMediaStreamDestination();
      oscillator.frequency.value = 387;
      oscillator.connect(media);
      const input = clock.createMediaStreamSource(media.stream);
      const recorder = new AudioWorkletNode(clock, "tide-recorder", { processorOptions: { liveASR: true } });
      input.connect(recorder);
      recorder.connect(clock.destination);
      const chunks = [];
      try {
        await clock.resume();
        oscillator.start();
        await new Promise((resolve, reject) => {
          const limit = setTimeout(() => reject(Error("worklet did not flush")), 15000);
          recorder.port.onmessage = ({ data }) => {
            if (data.type === "chunk") {
              chunks.push(data);
              if (chunks.length === 3) setTimeout(() => recorder.port.postMessage("stop"), 320);
            }
            if (data.type === "stopped") {
              clearTimeout(limit);
              resolve();
            }
          };
        });
      } finally {
        oscillator.stop();
        media.stream.getTracks().forEach((track) => track.stop());
        recorder.disconnect();
        await clock.close();
      }
      if (chunks.length !== 4 || chunks.some((c, i) => c.seq !== i || c.rate !== 16000))
        throw Error("worklet sequence/rate");
      const sessionStart = 39899;
      const path = "/recordings/" + recording;
      for (const chunk of chunks) {
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", chunk.pcm)),
          (n) => n.toString(16).padStart(2, "0")).join("");
        const start = sessionStart + Math.round((chunk.frame - chunks[0].frame) / 16);
        await get(path + "/chunks/" + chunk.seq, { method: "PUT", body: chunk.pcm,
          headers: { "X-Tide": "1", "Content-Type": "application/octet-stream",
            "X-Start-Ms": String(start), "X-Samples": String(chunk.pcm.byteLength / 2),
            "X-Uncertainty-Ms": "2", "X-Sha256": hash } });
      }
      await get(path + "/finalize", { method: "POST", headers: { "X-Tide": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ lastSeq: chunks.length - 1 }) });
      const sessionPath = "/sessions/" + session;
      const manifest = await (await get(sessionPath + "/audio-manifest")).json();
      const whole = sessionPath + "/audio?v=" + manifest.version;
      const wav = await (await get(whole)).arrayBuffer();
      const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(wav);
      const channel = decoded.getChannelData(0);
      let index = 0, maxError = 0;
      for (const chunk of chunks) {
        for (const value of new Int16Array(chunk.pcm))
          maxError = Math.max(maxError, Math.abs(channel[index++] - value / 32768));
      }
      const middle = Math.floor(channel.length / 2);
      const peak = (start) => channel.slice(start, start + 320).reduce((n, v) => Math.max(n, Math.abs(v)), 0);
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.muted = true;
      audio.preload = "metadata";
      document.body.append(audio);
      function once(name, timeout = 12000) {
        return new Promise((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer);
            audio.removeEventListener(name, done);
            audio.removeEventListener("error", fail);
          };
          const done = () => { cleanup(); resolve(); };
          const fail = () => { cleanup(); reject(Error("media " + name + " / " + (audio.error?.code ?? "timeout"))); };
          const timer = setTimeout(fail, timeout);
          audio.addEventListener(name, done);
          audio.addEventListener("error", fail);
        });
      }
      async function load(src) {
        const event = once("loadedmetadata");
        audio.src = base + src;
        await event;
        return audio.duration;
      }
      async function seek(seconds) {
        const event = once("seeked");
        audio.currentTime = seconds;
        await event;
        return audio.currentTime;
      }
      const oldDuration = await load(path + "/chunks/0/audio");
      const duration = await load(whole);
      const playToEnd = async () => {
        const ended = once("ended", 16000);
        await audio.play();
        await ended;
        return audio.currentTime;
      };
      const naturalEnd = await playToEnd();
      const evidenceMs = sessionStart + 4219;
      const span = manifest.spans.find((s) => s.startMs <= evidenceMs && evidenceMs < s.endMs);
      const middleSeek = await seek((span.mediaStartMs + evidenceMs - span.startMs) / 1000);
      await audio.play();
      while (audio.currentTime < middleSeek + 0.08) await once("timeupdate");
      audio.pause();
      const afterMiddle = audio.currentTime;
      const tailSeek = await seek(duration - 0.237);
      const tailEnd = await playToEnd();
      return { chunkSamples: chunks.map((c) => c.pcm.byteLength / 2), samples: index, decoded: channel.length,
        rate: decoded.sampleRate, maxError, middlePeak: peak(middle), tailPeak: peak(channel.length - 320),
        status: manifest.status, playableMs: manifest.playableMs, coveredStart: manifest.spans[0].startMs,
        oldDuration, duration, naturalEnd, middleSeek, afterMiddle, tailSeek, tailEnd, ended: audio.ended };
    }, { session, recording });
    assert.deepEqual(result.chunkSamples.slice(0, 3), [32000, 32000, 32000]);
    assert.ok(result.chunkSamples[3] > 0 && result.chunkSamples[3] < 32000);
    assert.equal(result.rate, 16000);
    assert.equal(result.decoded, result.samples);
    assert.ok(result.maxError <= 1 / 32768 && result.middlePeak > 0.1 && result.tailPeak > 0.1);
    assert.equal(result.status, "ready");
    assert.equal(result.coveredStart, 39899);
    assert.equal(result.playableMs, result.samples / 16);
    assert.equal(result.oldDuration, 2);
    assert.ok(Math.abs(result.duration - result.samples / 16000) <= 1 / 16000);
    assert.ok(Math.abs(result.naturalEnd - result.duration) < 0.002);
    assert.ok(Math.abs(result.middleSeek - 4.219) < 0.003 && result.afterMiddle > result.middleSeek);
    assert.ok(Math.abs(result.tailSeek - (result.duration - 0.237)) < 0.003);
    assert.ok(result.ended && Math.abs(result.tailEnd - result.duration) < 0.002);
    await page.goto(origin + "/audio-fixture?ui&session=" + session);
    const player = page.getByLabel("全场录音播放器");
    await page.waitForFunction(() => document.querySelector("audio")?.readyState >= 1);
    assert.ok(Math.abs(await player.evaluate((a) => a.duration) - result.duration) < 0.002);
    for (let click = 0; click < 2; click++) {
      await page.evaluate(() => window.audioFixture.seek(39899 + 4150, 39899 + 4490));
      await page.waitForFunction(() => {
        const a = document.querySelector("audio"); return !a.paused && a.currentTime >= 4.14 && a.currentTime < 4.45;
      });
      await page.waitForFunction(() => {
        const a = document.querySelector("audio"); return a.paused && Math.abs(a.currentTime - 4.49) < 0.012;
      });
    }
    await page.evaluate(() => window.audioFixture.seek(1000, 1500));
    await page.getByText("该时刻没有录音", { exact: true }).waitFor();
    await page.getByRole("button", { name: "从头播放全场" }).click();
    await page.waitForFunction(() => document.querySelector("audio").currentTime > 2.04);
    const beforeRefresh = await player.evaluate((a) => a.currentTime);
    await Promise.all([
      page.waitForResponse((res) => res.url().includes("/audio-manifest") && res.status() === 200),
      page.evaluate(() => window.audioFixture.refresh()),
    ]);
    assert.ok(await player.evaluate((a) => a.currentTime) >= beforeRefresh - 0.002);
    await page.waitForFunction(() => document.querySelector("audio").ended, undefined, { timeout: 16000 });
    result.componentEnded = await player.evaluate((a) => a.currentTime);
    assert.ok(Math.abs(result.componentEnded - result.duration) < 0.002);
    await page.goto(origin + "/audio-fixture?ui&session=" + partialSession);
    await page.getByText(/有 1 个录音分片缺失/).waitFor();
    await page.waitForFunction(() => document.querySelector("audio")?.readyState >= 1);
    await page.evaluate(() => window.audioFixture.seek(3200, 3300));
    await page.getByText("该时刻没有录音", { exact: true }).waitFor();
    assert.ok(await player.evaluate((a) => a.paused));
    result.componentGapAndPartial = true;
    return result;
  } finally {
    await browser.close();
  }
}


export async function buildAudioTestUi(root) {
  const web = fileURLToPath(new URL("../../web/", import.meta.url));
  const project = createRequire(join(web, "package.json"));
  const ts = project("typescript");
  const { webpack } = project("next/dist/compiled/webpack/webpack");
  const aliases = {};
  for (const [name, input] of [
    ["fixture-component", "components/tide/full-session-audio.tsx"],
    ["@/lib/postlive", "lib/postlive.ts"], ["@/lib/app-path", "lib/app-path.ts"],
  ]) {
    const filename = join(web, input);
    const compiled = ts.transpileModule(await readFile(filename, "utf8"), { fileName: filename,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
    const out = join(root, input.split("/").at(-1).replace(/\.tsx?$/, ".js"));
    await writeFile(out, compiled.outputText);
    aliases[name + "$"] = out;
  }
  const entry = join(root, "ui-entry.js");
  await writeFile(entry, [
    'import {createElement} from "react"; import {createRoot} from "react-dom/client";',
    'import {FullSessionAudio} from "fixture-component";',
    'const root = createRoot(document.getElementById("fixture"));',
    'const sessionId = new URL(location.href).searchParams.get("session"); let seek; let refreshKey=0;',
    'function render(){root.render(createElement(FullSessionAudio,{sessionId,refreshKey,seek}));}',
    'window.audioFixture={seek(time,end){seek={time,end};render()},refresh(){refreshKey++;render()}};render();',
  ].join("\n"));
  const compiler = webpack({ mode: "development", devtool: false, context: root, entry,
    output: { path: root, filename: "audio-component.js" },
    resolve: { alias: aliases, modules: [join(web, "node_modules"), "node_modules"] },
    plugins: [new webpack.DefinePlugin({ "process.env.NEXT_PUBLIC_TIDE_BASE_PATH": JSON.stringify("/tide-copilot") })] });
  try {
    await new Promise((resolve, reject) => compiler.run((error, stats) => {
      if (error || stats.hasErrors()) reject(error ?? Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  } finally {
    await new Promise((resolve, reject) => compiler.close((error) => error ? reject(error) : resolve()));
  }
  return join(root, "audio-component.js");
}


export async function checkLongBrowserAudio(origin, session) {
  const browser = await launchFixtureBrowser();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    await devtools.send("Network.enable");
    // Keep the full fixture outside Chromium's preload buffer when it seeks.
    await devtools.send("Network.emulateNetworkConditions", {
      offline: false, latency: 8, downloadThroughput: 384 * 1024, uploadThroughput: -1,
    });
    const rangeStarts = [];
    page.on("response", (res) => {
      if (res.request().resourceType() === "media" && res.url().includes("/sessions/" + session + "/audio?") && res.status() === 206) {
        const range = /^bytes (\d+)-\d+\/9047596$/.exec(res.headers()["content-range"] ?? "");
        if (range) rangeStarts.push(Number(range[1]));
      }
    });
    await page.goto(origin + "/audio-fixture?ui&session=" + session, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector("audio")?.readyState >= 1);
    await page.evaluate(() => window.audioFixture.seek(39899 + 141345, 39899 + 141745));
    await page.waitForFunction(() => {
      const a = document.querySelector("audio"); return a.paused && Math.abs(a.currentTime - 141.745) < 0.012;
    });
    const end = await page.locator("audio").evaluate(async (a) => {
      const seeked = new Promise((r) => a.addEventListener("seeked", r, { once: true }));
      a.currentTime = a.duration - 0.321;
      await seeked;
      const ended = new Promise((r) => a.addEventListener("ended", r, { once: true }));
      await a.play();
      await ended;
      return { duration: a.duration, ended: a.ended, time: a.currentTime };
    }, undefined, { timeout: 20000 });
    assert.ok(end.ended && Math.abs(end.time - 282.736) < 0.002 && Math.abs(end.duration - 282.736) < 0.002);
    assert.ok(rangeStarts.some((i) => i > 3500000 && i < 5500000), "middle native ranges " + rangeStarts);
    assert.ok(rangeStarts.some((i) => i > 8000000), "tail native ranges " + rangeStarts);
    return { rangeStarts, middleEvidenceEnd: 141.745, ...end };
  } finally {
    await browser.close();
  }
}
